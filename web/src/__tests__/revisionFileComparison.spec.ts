import { describe, expect, it } from 'vitest'

import type { ProjectFile } from '../api/projectFiles'
import { compareRevisionFiles } from '../history/revisionFileComparison'

const projectId = 'project-1'
const baseRevisionId = 'revision-a'
const targetRevisionId = 'revision-b'

function file(id: string, overrides: Partial<ProjectFile> = {}): ProjectFile {
    return {
        id,
        projectId,
        uploadedByUserId: 'user-1',
        contentSha256: 'a'.repeat(64),
        originalFilename: `${id}.step`,
        mediaType: null,
        createdAt: '2026-12-01T12:00:00Z',
        ...overrides,
    }
}

function compare(baseFiles: readonly ProjectFile[], targetFiles: readonly ProjectFile[]) {
    return compareRevisionFiles({
        projectId,
        baseRevisionId,
        targetRevisionId,
        baseFiles,
        targetFiles,
    })
}

describe('revision file comparison', () => {
    it('preserves comparison identities for two empty snapshots', () => {
        expect(compare([], [])).toEqual({
            projectId,
            baseRevisionId,
            targetRevisionId,
            added: [],
            removed: [],
            retained: [],
        })
    })

    it('classifies exact directional membership by source-file ID', () => {
        const removed = file('removed')
        const retained = file('retained')
        const added = file('added')
        const result = compare([retained, removed], [added, { ...retained }])

        expect(result.added).toEqual([added])
        expect(result.removed).toEqual([removed])
        expect(result.retained).toEqual([retained])
    })

    it('does not treat the same filename with different bytes as retained', () => {
        const before = file('old', { originalFilename: 'Bracket.step' })
        const after = file('new', {
            originalFilename: 'Bracket.step',
            contentSha256: 'b'.repeat(64),
        })

        const result = compare([before], [after])
        expect(result.removed).toEqual([before])
        expect(result.added).toEqual([after])
        expect(result.retained).toEqual([])
    })

    it('does not collapse distinct source records with identical content', () => {
        const before = file('old', { originalFilename: 'Bracket.step' })
        const after = file('new', { originalFilename: 'Bracket.step' })

        const result = compare([before], [after])
        expect(result.removed).toEqual([before])
        expect(result.added).toEqual([after])
        expect(result.retained).toEqual([])
    })

    it('keeps multiple same-name records within a snapshot distinct', () => {
        const first = file('a', { originalFilename: 'Bracket.step' })
        const second = file('b', { originalFilename: 'Bracket.step' })

        expect(compare([], [second, first]).added).toEqual([first, second])
    })

    it('reverses additions and removals without changing retained membership', () => {
        const first = file('first')
        const second = file('second')
        const shared = file('shared')
        const forward = compare([first, shared], [second, shared])
        const reverse = compareRevisionFiles({
            projectId,
            baseRevisionId: targetRevisionId,
            targetRevisionId: baseRevisionId,
            baseFiles: [second, shared],
            targetFiles: [first, shared],
        })

        expect(reverse.baseRevisionId).toBe(targetRevisionId)
        expect(reverse.targetRevisionId).toBe(baseRevisionId)
        expect(reverse.added).toEqual(forward.removed)
        expect(reverse.removed).toEqual(forward.added)
        expect(reverse.retained).toEqual(forward.retained)
    })

    it('returns deterministic ID-ordered groups regardless of input order', () => {
        const a = file('a')
        const b = file('b')
        const c = file('c')
        const d = file('d')
        const e = file('e')
        const f = file('f')
        const result = compare([d, f, b, e], [c, f, a, e])

        expect(result.added).toEqual([a, c])
        expect(result.removed).toEqual([b, d])
        expect(result.retained).toEqual([e, f])
        expect(compare([e, b, f, d], [a, e, c, f])).toEqual(result)
    })

    it('does not mutate input arrays or alias input file records', () => {
        const before = Object.freeze(file('before'))
        const after = Object.freeze(file('after'))
        const shared = Object.freeze(file('shared'))
        const base = Object.freeze([shared, before])
        const target = Object.freeze([shared, after])
        const result = compare(base, target)

        expect(base).toEqual([shared, before])
        expect(target).toEqual([shared, after])
        expect(result.removed[0]).not.toBe(before)
        expect(result.added[0]).not.toBe(after)
        expect(result.retained[0]).not.toBe(shared)
    })

    it.each(['base', 'target'] as const)('rejects duplicate IDs in the %s snapshot', (side) => {
        const record = file('duplicate')
        const duplicates = [record, { ...record }]

        expect(() =>
            compare(side === 'base' ? duplicates : [], side === 'target' ? duplicates : []),
        ).toThrow(/duplicate/i)
    })

    it.each(['base', 'target'] as const)('rejects foreign project files on the %s side', (side) => {
        const foreign = file('foreign', { projectId: 'other-project' })

        expect(() =>
            compare(side === 'base' ? [foreign] : [], side === 'target' ? [foreign] : []),
        ).toThrow(/project/i)
    })

    it('rejects malformed source-content hashes', () => {
        expect(() => compare([file('bad', { contentSha256: 'not-a-hash' })], [])).toThrow(
            /invalid/i,
        )
    })

    it.each([
        { contentSha256: 'b'.repeat(64) },
        { originalFilename: 'renamed.step' },
        { uploadedByUserId: 'other-user' },
        { mediaType: 'application/octet-stream' },
        { createdAt: '2026-12-02T12:00:00Z' },
    ])('rejects conflicting immutable metadata for a shared ID: %j', (overrides) => {
        expect(() => compare([file('shared')], [file('shared', overrides)])).toThrow(/conflict/i)
    })

    it.each(['projectId', 'baseRevisionId', 'targetRevisionId'] as const)(
        'rejects blank comparison identity: %s',
        (key) => {
            expect(() =>
                compareRevisionFiles({
                    projectId,
                    baseRevisionId,
                    targetRevisionId,
                    baseFiles: [],
                    targetFiles: [],
                    [key]: ' ',
                }),
            ).toThrow(/identity/i)
        },
    )

    it('supports comparing a revision against itself with identical membership', () => {
        const a = file('a')
        const b = file('b')
        const result = compareRevisionFiles({
            projectId,
            baseRevisionId,
            targetRevisionId: baseRevisionId,
            baseFiles: [b, a],
            targetFiles: [{ ...a }, { ...b }],
        })

        expect(result.added).toEqual([])
        expect(result.removed).toEqual([])
        expect(result.retained).toEqual([a, b])
    })

    it('rejects inconsistent membership for the same immutable revision ID', () => {
        expect(() =>
            compareRevisionFiles({
                projectId,
                baseRevisionId,
                targetRevisionId: baseRevisionId,
                baseFiles: [file('a')],
                targetFiles: [file('b')],
            }),
        ).toThrow(/same revision/i)
    })
})
