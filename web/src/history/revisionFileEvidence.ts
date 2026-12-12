import type { ProjectFile } from '../api/projectFiles'
import {
    compareRevisionFiles,
    type RevisionFileComparison,
    type RevisionFileComparisonInput,
} from './revisionFileComparison'

type FileEvidenceGroup = {
    readonly removed: readonly Readonly<ProjectFile>[]
    readonly added: readonly Readonly<ProjectFile>[]
}

export type ContentMatchGroup = FileEvidenceGroup & {
    readonly contentSha256: string
}

export type FilenameMatchClassification = 'same-content' | 'different-content' | 'ambiguous'

export type FilenameMatchGroup = FileEvidenceGroup & {
    readonly originalFilename: string
    readonly classification: FilenameMatchClassification
}

export type RevisionFileEvidence = {
    readonly membership: RevisionFileComparison
    readonly contentMatches: readonly ContentMatchGroup[]
    readonly filenameMatches: readonly FilenameMatchGroup[]
}

type KeyedEvidenceGroup = FileEvidenceGroup & {
    readonly key: string
}

type EvidenceKey = 'contentSha256' | 'originalFilename'

function groupFiles(
    files: readonly Readonly<ProjectFile>[],
    key: EvidenceKey,
): Map<string, Readonly<ProjectFile>[]> {
    const groups = new Map<string, Readonly<ProjectFile>[]>()

    for (const file of files) {
        const value = file[key]
        const group = groups.get(value)

        if (group === undefined) {
            groups.set(value, [file])
        } else {
            group.push(file)
        }
    }

    return groups
}

function matchingGroups(
    membership: RevisionFileComparison,
    key: EvidenceKey,
): KeyedEvidenceGroup[] {
    const removedGroups = groupFiles(membership.removed, key)
    const addedGroups = groupFiles(membership.added, key)
    const matches: KeyedEvidenceGroup[] = []

    // Membership already provides deterministic file-ID ordering.
    for (const [value, removed] of removedGroups) {
        const added = addedGroups.get(value)

        if (added !== undefined) {
            matches.push({ key: value, removed, added })
        }
    }

    return matches.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

function classifyFilenameMatch(group: FileEvidenceGroup): FilenameMatchClassification {
    const [before] = group.removed
    const [after] = group.added

    if (group.removed.length !== 1 || group.added.length !== 1 || !before || !after) {
        return 'ambiguous'
    }

    return before.contentSha256 === after.contentSha256 ? 'same-content' : 'different-content'
}

// Evidence supplements exact membership; it never establishes logical file lineage.
// Hash and filename groups are independent and may contain overlapping records.
export function compareRevisionFileEvidence(
    input: RevisionFileComparisonInput,
): RevisionFileEvidence {
    const membership = compareRevisionFiles(input)

    const contentMatches: ContentMatchGroup[] = matchingGroups(membership, 'contentSha256').map(
        ({ key, removed, added }) => ({ contentSha256: key, removed, added }),
    )

    const filenameMatches: FilenameMatchGroup[] = matchingGroups(
        membership,
        'originalFilename',
    ).map(({ key, removed, added }) => ({
        originalFilename: key,
        classification: classifyFilenameMatch({ removed, added }),
        removed,
        added,
    }))

    return { membership, contentMatches, filenameMatches }
}
