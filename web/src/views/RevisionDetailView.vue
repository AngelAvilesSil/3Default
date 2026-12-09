<script setup lang="ts">
    import { computed, defineAsyncComponent, onUnmounted, ref, watch } from 'vue'
    import { useRoute, useRouter } from 'vue-router'

    import { type ProjectFile } from '../api/projectFiles'
    import { getProject, ProjectRequestError, type Project } from '../api/projects'
    import {
        getProjectRevision,
        listProjectRevisionFiles,
        RevisionRequestError,
        type ProjectRevision,
    } from '../api/revisions'
    import AppButton from '../components/ui/AppButton.vue'
    import CopyableId from '../components/ui/CopyableId.vue'
    import RevisionId from '../components/ui/RevisionId.vue'
    import { useSessionStore } from '../stores/session'

    const HistoricalFilePreview = defineAsyncComponent(
        () => import('../components/HistoricalFilePreview.vue'),
    )

    const props = defineProps<{
        projectId: string
        revisionId: string
    }>()

    const route = useRoute()
    const router = useRouter()
    const session = useSessionStore()

    type LoadState = 'loading' | 'ready' | 'unavailable' | 'error'

    const state = ref<LoadState>('loading')
    const project = ref<Project | null>(null)
    const revision = ref<ProjectRevision | null>(null)
    const files = ref<ProjectFile[]>([])
    const selectedFileId = ref<string | null>(null)
    const unavailableMessage = ref('')
    const errorMessage = ref('')

    let activeController: AbortController | null = null

    const selectedFile = computed(
        () => files.value.find((file) => file.id === selectedFileId.value) ?? null,
    )

    // This is a navigation hint, not revision ownership data.
    const sourceBranchId = computed(() => {
        const value = route.query.fromBranchId
        return typeof value === 'string' && value.trim() ? value : null
    })

    const sourceOverviewBranchId = computed(() => {
        const value = route.query.fromOverviewBranchId
        return typeof value === 'string' && value.trim() ? value : null
    })

    const returnDestination = computed(() => {
        if (sourceBranchId.value !== null) {
            return {
                name: 'project-branch-history',
                params: {
                    projectId: props.projectId,
                    branchId: sourceBranchId.value,
                },
            }
        }

        return {
            name: 'project-overview',
            params: { projectId: props.projectId },
            ...(sourceOverviewBranchId.value === null
                ? {}
                : { query: { branchId: sourceOverviewBranchId.value } }),
        }
    })

    function isCurrent(
        controller: AbortController,
        projectId: string,
        revisionId: string,
    ): boolean {
        return (
            !controller.signal.aborted &&
            activeController === controller &&
            props.projectId === projectId &&
            props.revisionId === revisionId
        )
    }

    async function redirectToLogin(): Promise<void> {
        const returnPath = route.fullPath
        session.invalidate()

        await router.replace({
            name: 'login',
            query: { redirect: returnPath },
        })
    }

    function selectFile(fileId: string): void {
        if (state.value !== 'ready') {
            return
        }

        if (files.value.some((file) => file.id === fileId)) {
            selectedFileId.value = fileId
        }
    }

    function closeFileInspection(): void {
        selectedFileId.value = null
    }

    async function loadRevision(): Promise<void> {
        activeController?.abort()

        const controller = new AbortController()
        activeController = controller

        const projectId = props.projectId
        const revisionId = props.revisionId

        state.value = 'loading'
        project.value = null
        revision.value = null
        files.value = []
        selectedFileId.value = null
        unavailableMessage.value = ''
        errorMessage.value = ''

        if (!projectId.trim() || !revisionId.trim()) {
            state.value = 'unavailable'
            unavailableMessage.value = 'This revision link is invalid.'
            activeController = null
            return
        }

        try {
            const loadedProject = await getProject(projectId, controller.signal)

            if (!isCurrent(controller, projectId, revisionId)) {
                return
            }

            if (loadedProject.id !== projectId) {
                throw new Error('Unexpected project identity')
            }

            const loadedRevision = await getProjectRevision(
                projectId,
                revisionId,
                controller.signal,
            )

            if (!isCurrent(controller, projectId, revisionId)) {
                return
            }

            if (loadedRevision.id !== revisionId || loadedRevision.projectId !== projectId) {
                throw new Error('Unexpected revision identity')
            }

            const loadedFiles = await listProjectRevisionFiles(
                projectId,
                revisionId,
                controller.signal,
            )

            if (!isCurrent(controller, projectId, revisionId)) {
                return
            }

            if (loadedFiles.some((file) => file.projectId !== projectId)) {
                throw new Error('Unexpected revision file identity')
            }

            project.value = loadedProject
            revision.value = loadedRevision
            files.value = loadedFiles
            state.value = 'ready'
        } catch (error) {
            if (!isCurrent(controller, projectId, revisionId)) {
                return
            }

            if (
                (error instanceof ProjectRequestError || error instanceof RevisionRequestError) &&
                error.status === 401
            ) {
                await redirectToLogin()
                return
            }

            if (
                (error instanceof ProjectRequestError || error instanceof RevisionRequestError) &&
                [400, 403, 404].includes(error.status)
            ) {
                state.value = 'unavailable'
                unavailableMessage.value = 'This revision was not found or is not accessible.'
                return
            }

            state.value = 'error'
            errorMessage.value = 'Unable to load revision details. Please try again.'
        } finally {
            if (activeController === controller) {
                activeController = null
            }
        }
    }

    watch(
        () => [props.projectId, props.revisionId],
        () => {
            void loadRevision()
        },
        { immediate: true },
    )

    onUnmounted(() => {
        activeController?.abort()
        activeController = null
    })
</script>

<template>
    <section class="revision-detail" aria-labelledby="revision-detail-heading">
        <RouterLink class="revision-detail__back" :to="returnDestination">
            {{
                sourceBranchId !== null
                    ? 'Back to branch history'
                    : sourceOverviewBranchId !== null
                      ? 'Back to project overview'
                      : 'Back to project'
            }}
        </RouterLink>

        <header class="revision-detail__header">
            <h2 id="revision-detail-heading">Revision details</h2>
            <p v-if="project">{{ project.name }}</p>
        </header>

        <p v-if="state === 'loading'" role="status">Loading revision details...</p>

        <p v-else-if="state === 'unavailable'" role="alert">
            {{ unavailableMessage }}
        </p>

        <div v-else-if="state === 'error'" class="revision-detail__feedback">
            <p role="alert">{{ errorMessage }}</p>
            <AppButton variant="secondary" @click="loadRevision()">Try again</AppButton>
        </div>

        <div v-else-if="state === 'ready' && revision">
            <section class="revision-detail__section" aria-labelledby="revision-message-heading">
                <h3 id="revision-message-heading">{{ revision.message }}</h3>

                <dl class="revision-detail__metadata">
                    <div>
                        <dt>Revision ID</dt>
                        <dd>
                            <RevisionId :id="revision.id" />
                        </dd>
                    </div>
                    <div>
                        <dt>Created</dt>
                        <dd>
                            <time :datetime="revision.createdAt">
                                {{ new Date(revision.createdAt).toLocaleString() }}
                            </time>
                        </dd>
                    </div>
                    <div>
                        <dt>Author</dt>
                        <dd class="revision-detail__author">
                            <span class="revision-detail__author-name">
                                {{ revision.authorDisplayName ?? 'Unknown author' }}
                            </span>
                            <span class="revision-detail__author-id">
                                <span>User ID</span>
                                <CopyableId :id="revision.authorUserId" label="user" kind="user" />
                            </span>
                        </dd>
                    </div>
                    <div>
                        <dt>Parent</dt>
                        <dd>
                            <RevisionId
                                v-if="revision.parentRevisionId"
                                :id="revision.parentRevisionId"
                                label="parent revision"
                            />
                            <span v-else>None (root revision)</span>
                        </dd>
                    </div>
                    <div v-if="revision.mergeParentRevisionId">
                        <dt>Merge parent</dt>
                        <dd>
                            <RevisionId
                                :id="revision.mergeParentRevisionId"
                                label="merge parent revision"
                            />
                        </dd>
                    </div>
                </dl>
            </section>

            <RouterLink
                class="revision-detail__create-branch"
                :to="{
                    name: 'create-project-branch',
                    params: {
                        projectId: props.projectId,
                        revisionId: revision.id,
                    },
                    query: sourceBranchId === null ? {} : { fromBranchId: sourceBranchId },
                }"
            >
                Create branch from this revision
            </RouterLink>

            <section class="revision-detail__section" aria-labelledby="revision-files-heading">
                <h3 id="revision-files-heading">Files in this revision ({{ files.length }})</h3>

                <p class="revision-detail__note">
                    These are the exact project-file records selected for this revision, not every
                    file uploaded to the project. This view does not calculate CAD geometry
                    differences.
                </p>

                <p v-if="files.length === 0" class="revision-detail__empty">
                    This revision contains no source files.
                </p>

                <div
                    v-else
                    class="revision-detail__file-workspace"
                    :class="{
                        'revision-detail__file-workspace--inspecting': selectedFile !== null,
                    }"
                >
                    <ul class="revision-detail__files">
                        <li v-for="file in files" :key="file.id" class="revision-detail__file">
                            <div class="revision-detail__file-heading">
                                <strong>{{ file.originalFilename }}</strong>
                                <AppButton
                                    :variant="selectedFileId === file.id ? 'primary' : 'secondary'"
                                    :aria-label="`Inspect historical file ${file.originalFilename}`"
                                    :aria-pressed="selectedFileId === file.id"
                                    @click="selectFile(file.id)"
                                >
                                    Inspect file
                                </AppButton>
                            </div>

                            <dl class="revision-detail__metadata">
                                <div>
                                    <dt>File ID</dt>
                                    <dd>
                                        <code>{{ file.id }}</code>
                                    </dd>
                                </div>
                                <div>
                                    <dt>SHA-256</dt>
                                    <dd>
                                        <code>{{ file.contentSha256 }}</code>
                                    </dd>
                                </div>
                                <div>
                                    <dt>Uploaded</dt>
                                    <dd>
                                        <time :datetime="file.createdAt">
                                            {{ new Date(file.createdAt).toLocaleString() }}
                                        </time>
                                    </dd>
                                </div>
                            </dl>
                        </li>
                    </ul>

                    <section
                        v-if="selectedFile"
                        class="revision-detail__inspector"
                        aria-labelledby="revision-detail-inspector-heading"
                    >
                        <div class="revision-detail__inspector-header">
                            <div>
                                <h4 id="revision-detail-inspector-heading">
                                    Historical file inspection
                                </h4>
                                <p class="revision-detail__inspector-filename">
                                    {{ selectedFile.originalFilename }}
                                </p>
                            </div>

                            <AppButton
                                variant="secondary"
                                aria-label="Close historical file inspection"
                                @click="closeFileInspection"
                            >
                                Close
                            </AppButton>
                        </div>

                        <p class="revision-detail__note">
                            This source-file record belongs to the inspected revision. Selecting it
                            does not modify the revision or switch branches.
                        </p>

                        <dl class="revision-detail__metadata">
                            <div>
                                <dt>Source file ID</dt>
                                <dd>
                                    <code>{{ selectedFile.id }}</code>
                                </dd>
                            </div>
                            <div>
                                <dt>Source SHA-256</dt>
                                <dd>
                                    <code>{{ selectedFile.contentSha256 }}</code>
                                </dd>
                            </div>
                            <div>
                                <dt>Uploaded</dt>
                                <dd>
                                    <time :datetime="selectedFile.createdAt">
                                        {{ new Date(selectedFile.createdAt).toLocaleString() }}
                                    </time>
                                </dd>
                            </div>
                        </dl>

                        <section
                            class="revision-detail__derived-preview"
                            aria-label="Existing derived GLB preview"
                        >
                            <h5>Existing GLB preview</h5>
                            <p class="revision-detail__note">
                                The source file belongs to this exact revision. Its existing GLB
                                preview may have been generated later; it is not a preserved
                                rendering from the revision date.
                            </p>

                            <HistoricalFilePreview
                                :project-id="props.projectId"
                                :project-file-id="selectedFile.id"
                                @unauthorized="redirectToLogin"
                            />
                        </section>
                    </section>
                </div>
            </section>
        </div>
    </section>
</template>

<style scoped>
    .revision-detail {
        box-sizing: border-box;
        width: 100%;
        padding: var(--space-6) var(--space-4);
    }

    .revision-detail__back {
        color: var(--color-action);
    }

    .revision-detail__create-branch {
        display: inline-flex;
        align-items: center;
        min-height: 2.5rem;
        margin-top: var(--space-4);
        padding: var(--space-2) var(--space-4);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        background: var(--color-surface);
        color: var(--color-text);
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-semibold);
        text-decoration: none;
    }

    .revision-detail__create-branch:hover {
        background: var(--color-page);
    }

    .revision-detail__create-branch:focus-visible {
        outline: 3px solid var(--color-focus-ring);
        outline-offset: 2px;
    }

    .revision-detail__back:focus-visible {
        outline: 3px solid var(--color-focus-ring);
        outline-offset: 2px;
    }

    .revision-detail__header {
        margin-top: var(--space-4);
    }

    .revision-detail__header h2 {
        margin: 0;
    }

    .revision-detail__header p,
    .revision-detail__note,
    .revision-detail__empty {
        color: var(--color-text-muted);
    }

    .revision-detail__section,
    .revision-detail__feedback {
        margin-top: var(--space-5);
        padding: var(--space-4);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        background: var(--color-surface);
    }

    .revision-detail__section h3 {
        margin: 0;
        overflow-wrap: anywhere;
    }

    .revision-detail__metadata {
        display: grid;
        gap: var(--space-2);
        margin: var(--space-4) 0 0;
    }

    .revision-detail__metadata > div {
        display: grid;
        grid-template-columns: minmax(0, 7rem) minmax(0, 1fr);
        gap: var(--space-2);
    }

    .revision-detail__metadata dt {
        color: var(--color-text-muted);
    }

    .revision-detail__metadata dd {
        min-width: 0;
        margin: 0;
        overflow-wrap: anywhere;
    }

    .revision-detail__metadata code {
        font-family: var(--font-family-mono);
        overflow-wrap: anywhere;
    }

    .revision-detail__author {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: var(--space-1);
    }

    .revision-detail__author-name {
        font-weight: var(--font-weight-semibold);
    }

    .revision-detail__author-id {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
    }

    .revision-detail__file-workspace {
        min-width: 0;
    }

    .revision-detail__file-workspace--inspecting {
        display: grid;
        grid-template-columns: minmax(0, 19fr) minmax(0, 31fr);
        align-items: start;
        gap: var(--space-4);
    }

    .revision-detail__file-heading,
    .revision-detail__inspector-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        flex-wrap: wrap;
        gap: var(--space-3);
    }

    .revision-detail__inspector {
        min-width: 0;
        margin-top: var(--space-4);
        padding: var(--space-4);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        background: var(--color-page);
    }

    .revision-detail__inspector h4 {
        margin: 0;
        font-size: var(--font-size-base);
    }

    .revision-detail__inspector-filename {
        margin-bottom: 0;
        overflow-wrap: anywhere;
        font-weight: var(--font-weight-semibold);
    }

    .revision-detail__derived-preview {
        min-width: 0;
        margin-top: var(--space-4);
        padding-top: var(--space-4);
        border-top: 1px solid var(--color-border);
    }

    .revision-detail__derived-preview h5 {
        margin: 0;
        font-size: var(--font-size-sm);
    }

    .revision-detail__files {
        padding: 0;
        margin: var(--space-4) 0 0;
        list-style: none;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
    }

    .revision-detail__file {
        padding: var(--space-4);
        overflow-wrap: anywhere;
    }

    .revision-detail__file + .revision-detail__file {
        border-top: 1px solid var(--color-border);
    }

    .revision-detail__file .revision-detail__metadata {
        margin-top: var(--space-2);
    }

    @media (max-width: 52rem) {
        .revision-detail__file-workspace--inspecting {
            grid-template-columns: minmax(0, 1fr);
        }
    }

    @media (max-width: 40rem) {
        .revision-detail__metadata > div {
            grid-template-columns: minmax(0, 1fr);
        }
    }
</style>
