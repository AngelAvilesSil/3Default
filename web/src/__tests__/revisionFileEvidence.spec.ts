import { describe, expect, it } from 'vitest'

import type { ProjectFile } from '../api/projectFiles'
import { compareRevisionFiles } from '../history/revisionFileComparison'
import { compareRevisionFileEvidence } from '../history/revisionFileEvidence'

const projectId = 'project-1'
const baseRevisionId = 'revision-a'
const targetRevisionId = 'revision-b'
const hashA = 'a'.repeat(64)
const hashB = 'b'.repeat(64)
const hashC = 'c'.repeat(64)

function file(id: string, originalFilename: string, contentSha256 = hashA): ProjectFile {
    return {
        id,
        projectId,
        uploadedByUserId: 'user-1',
        contentSha256,
        originalFilename,
        mediaType: null,
        createdAt: '2026-12-01T12:00:00Z',
    }
}

function input(baseFiles: readonly ProjectFile[], targetFiles: readonly ProjectFile[]) {
    return { projectId, baseRevisionId, targetRevisionId, baseFiles, targetFiles }
}

function compare(baseFiles: readonly ProjectFile[], targetFiles: readonly ProjectFile[]) {
    return compareRevisionFileEvidence(input(baseFiles, targetFiles))
}

describe('revision file comparison evidence', () => {
    it('returns no evidence for empty snapshots', () => {
        expect(compare([], [])).toEqual({
            membership: compareRevisionFiles(input([], [])),
            contentMatches: [],
            filenameMatches: [],
        })
    })

    it('preserves exact membership even when evidence links distinct records', () => {
        const before = file('old', 'Bracket.step')
        const after = file('new', 'Bracket.step', hashB)
        const shared = file('shared', 'Cover.step', hashC)
        const request = input([before, shared], [after, shared])

        expect(compareRevisionFileEvidence(request).membership).toEqual(
            compareRevisionFiles(request),
        )
    })

    it('groups matching recorded hashes across different filenames', () => {
        const before = file('old', 'Cover.step')
        const after = file('new', 'Cover-final.step')
        const result = compare([before], [after])

        expect(result.contentMatches).toEqual([
            { contentSha256: hashA, removed: [before], added: [after] },
        ])
        expect(result.filenameMatches).toEqual([])
    })

    it('reports both kinds of evidence for a same-name same-content upload', () => {
        const before = file('old', 'Bracket.step')
        const after = file('new', 'Bracket.step')
        const result = compare([before], [after])

        expect(result.contentMatches).toEqual([
            { contentSha256: hashA, removed: [before], added: [after] },
        ])
        expect(result.filenameMatches).toEqual([
            {
                originalFilename: 'Bracket.step',
                classification: 'same-content',
                removed: [before],
                added: [after],
            },
        ])
    })

    it('reports differing content under the same filename without changing membership', () => {
        const before = file('old', 'Bracket.step')
        const after = file('new', 'Bracket.step', hashB)
        const result = compare([before], [after])

        expect(result.contentMatches).toEqual([])
        expect(result.filenameMatches).toEqual([
            {
                originalFilename: 'Bracket.step',
                classification: 'different-content',
                removed: [before],
                added: [after],
            },
        ])
        expect(result.membership.removed).toEqual([before])
        expect(result.membership.added).toEqual([after])
        expect(result.membership.retained).toEqual([])
    })

    it('keeps all records in many-to-many matching-content groups', () => {
        const a = file('a', 'A.step')
        const b = file('b', 'B.step')
        const c = file('c', 'C.step')
        const d = file('d', 'D.step')
        const e = file('e', 'E.step')

        expect(compare([b, a], [e, d, c]).contentMatches).toEqual([
            { contentSha256: hashA, removed: [a, b], added: [c, d, e] },
        ])
    })

    it.each([false, true])('keeps duplicate filename groups ambiguous (reverse: %s)', (reverse) => {
        const a = file('a', 'Bracket.step')
        const b = file('b', 'Bracket.step', hashB)
        const c = file('c', 'Bracket.step', hashC)
        const removed = reverse ? [c] : [a, b]
        const added = reverse ? [a, b] : [c]

        expect(compare(removed, added).filenameMatches).toEqual([
            { originalFilename: 'Bracket.step', classification: 'ambiguous', removed, added },
        ])
    })

    it('does not normalize filename case or manufacture a relationship', () => {
        const before = file('old', 'Bracket.step')
        const after = file('new', 'bracket.step', hashB)
        const result = compare([before], [after])

        expect(result.contentMatches).toEqual([])
        expect(result.filenameMatches).toEqual([])
    })

    it('excludes retained records and one-sided keys from both evidence collections', () => {
        const shared = file('shared', 'Bracket.step')
        const added = file('new', 'Bracket.step')
        const removed = file('old', 'Other.step', hashB)
        const result = compare([shared, removed], [shared, added])

        expect(result.contentMatches).toEqual([])
        expect(result.filenameMatches).toEqual([])
        expect(result.membership.retained).toEqual([shared])
    })

    it('preserves independent evidence when filename and hash groups overlap', () => {
        const before = file('old', 'Bracket.step')
        const sameName = file('new-name', 'Bracket.step', hashB)
        const sameContent = file('new-hash', 'Other.step')
        const result = compare([before], [sameName, sameContent])

        expect(result.contentMatches).toEqual([
            { contentSha256: hashA, removed: [before], added: [sameContent] },
        ])
        expect(result.filenameMatches).toEqual([
            {
                originalFilename: 'Bracket.step',
                classification: 'different-content',
                removed: [before],
                added: [sameName],
            },
        ])
    })

    it('orders groups and members deterministically without mutating inputs', () => {
        const a = Object.freeze(file('a', 'Z.step', hashB))
        const b = Object.freeze(file('b', 'A.step'))
        const c = Object.freeze(file('c', 'A.step'))
        const d = Object.freeze(file('d', 'Z.step', hashB))
        const base = Object.freeze([a, b])
        const target = Object.freeze([d, c])
        const result = compare(base, target)

        expect(result.contentMatches.map((group) => group.contentSha256)).toEqual([hashA, hashB])
        expect(result.filenameMatches.map((group) => group.originalFilename)).toEqual([
            'A.step',
            'Z.step',
        ])
        expect(compare([b, a], [c, d])).toEqual(result)
        expect(base).toEqual([a, b])
        expect(target).toEqual([d, c])
        expect(result.contentMatches[0]?.removed[0]).not.toBe(b)
    })

    it('reverses evidence direction without inventing new relationships', () => {
        const before = file('old', 'Bracket.step')
        const after = file('new', 'Bracket.step')
        const forward = compare([before], [after])
        const reverse = compareRevisionFileEvidence({
            ...input([after], [before]),
            baseRevisionId: targetRevisionId,
            targetRevisionId: baseRevisionId,
        })

        expect(reverse.contentMatches).toEqual(
            forward.contentMatches.map((group) => ({
                ...group,
                removed: group.added,
                added: group.removed,
            })),
        )
        expect(reverse.filenameMatches).toEqual(
            forward.filenameMatches.map((group) => ({
                ...group,
                removed: group.added,
                added: group.removed,
            })),
        )
    })

    it('propagates membership integrity failures', () => {
        const record = file('duplicate', 'Bracket.step')

        expect(() => compare([record, { ...record }], [])).toThrow(/duplicate/i)
        expect(() => compare([record], [{ ...record, contentSha256: hashB }])).toThrow(/conflict/i)
        expect(() => compare([], [{ ...record, projectId: 'foreign' }])).toThrow(/project/i)
    })

    it('produces no change evidence for a consistent self-comparison', () => {
        const record = file('shared', 'Bracket.step')
        const result = compareRevisionFileEvidence({
            ...input([record], [{ ...record }]),
            targetRevisionId: baseRevisionId,
        })

        expect(result.membership.retained).toEqual([record])
        expect(result.contentMatches).toEqual([])
        expect(result.filenameMatches).toEqual([])
    })
})
