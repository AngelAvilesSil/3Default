import { isProjectFile, type ProjectFile } from '../api/projectFiles'

export type RevisionFileComparisonInput = {
    readonly projectId: string
    readonly baseRevisionId: string
    readonly targetRevisionId: string
    readonly baseFiles: readonly ProjectFile[]
    readonly targetFiles: readonly ProjectFile[]
}

export type RevisionFileComparison = {
    readonly projectId: string
    readonly baseRevisionId: string
    readonly targetRevisionId: string
    readonly added: readonly Readonly<ProjectFile>[]
    readonly removed: readonly Readonly<ProjectFile>[]
    readonly retained: readonly Readonly<ProjectFile>[]
}

function compareIds(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}

function copyFile(file: ProjectFile): Readonly<ProjectFile> {
    return {
        id: file.id,
        projectId: file.projectId,
        uploadedByUserId: file.uploadedByUserId,
        contentSha256: file.contentSha256,
        originalFilename: file.originalFilename,
        mediaType: file.mediaType,
        createdAt: file.createdAt,
    }
}

function sameFile(a: Readonly<ProjectFile>, b: Readonly<ProjectFile>): boolean {
    return (
        a.id === b.id &&
        a.projectId === b.projectId &&
        a.uploadedByUserId === b.uploadedByUserId &&
        a.contentSha256 === b.contentSha256 &&
        a.originalFilename === b.originalFilename &&
        a.mediaType === b.mediaType &&
        a.createdAt === b.createdAt
    )
}

function indexSnapshot(
    files: readonly ProjectFile[],
    projectId: string,
    side: 'base' | 'target',
): Map<string, Readonly<ProjectFile>> {
    const indexed = new Map<string, Readonly<ProjectFile>>()

    for (const file of files) {
        if (!isProjectFile(file)) {
            throw new Error(`Invalid project file in ${side} snapshot`)
        }

        if (file.projectId !== projectId) {
            throw new Error(`File belongs to another project: ${file.id}`)
        }

        if (indexed.has(file.id)) {
            throw new Error(`Duplicate file ID in ${side} snapshot: ${file.id}`)
        }

        indexed.set(file.id, copyFile(file))
    }

    return indexed
}

// Compare exact snapshot membership, not inferred logical file lineage.
// The caller supplies the snapshots for the stated revision identities.
export function compareRevisionFiles(input: RevisionFileComparisonInput): RevisionFileComparison {
    const { projectId, baseRevisionId, targetRevisionId, baseFiles, targetFiles } = input

    if ([projectId, baseRevisionId, targetRevisionId].some((id) => !id.trim())) {
        throw new Error('Invalid revision comparison identity')
    }

    const base = indexSnapshot(baseFiles, projectId, 'base')
    const target = indexSnapshot(targetFiles, projectId, 'target')

    const added: Readonly<ProjectFile>[] = []
    const removed: Readonly<ProjectFile>[] = []
    const retained: Readonly<ProjectFile>[] = []

    for (const [id, file] of base) {
        const targetFile = target.get(id)

        if (targetFile === undefined) {
            removed.push(file)
        } else {
            if (!sameFile(file, targetFile)) {
                throw new Error(`Conflicting immutable file metadata: ${id}`)
            }

            retained.push(file)
        }
    }

    for (const [id, file] of target) {
        if (!base.has(id)) {
            added.push(file)
        }
    }

    if (baseRevisionId === targetRevisionId && (added.length > 0 || removed.length > 0)) {
        throw new Error('Inconsistent file membership for the same revision')
    }

    const byId = (a: Readonly<ProjectFile>, b: Readonly<ProjectFile>) => compareIds(a.id, b.id)

    return {
        projectId,
        baseRevisionId,
        targetRevisionId,
        added: added.sort(byId),
        removed: removed.sort(byId),
        retained: retained.sort(byId),
    }
}
