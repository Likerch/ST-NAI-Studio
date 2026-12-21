// Passport generation (0.16.2): a broken answer is read as far as it goes, and a failure says it is the passports
// that failed (with why), not a translation.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NaiError } from '../../src/core/errors';

const state = vi.hoisted(() => ({ answer: '' as string | Error }));

vi.mock('../../src/core/i18n', () => ({ t: (key: string) => key }));
vi.mock('../../src/core/context', () => ({ ctx: () => ({ substituteParams: (text: string) => text }) }));
vi.mock('../../src/features/characters/passport-store', () => ({ loadCharacter: vi.fn() }));
vi.mock('../../src/features/language/llm', () => ({
    askLlm: vi.fn(async () => {
        if (state.answer instanceof Error) throw state.answer;
        return state.answer;
    }),
}));

const { generateEntryPassport } = await import('../../src/features/characters/passport-generator');

async function failure(): Promise<NaiError> {
    try {
        await generateEntryPassport({ name: 'Mill', kind: 'location', description: 'An old mill by the river.' });
    } catch (error) {
        return error as NaiError;
    }
    throw new Error('expected a failure');
}

describe('passport generation', () => {
    beforeEach(() => {
        state.answer = '';
    });

    it('reads an answer whose kind was written as a key', async () => {
        state.answer = '{"passports": [{"kind": "location": "Old Mill", "tags": "mill, river, wooden wheel"}]}';
        const passport = await generateEntryPassport({ name: 'Mill', kind: 'location', description: 'An old mill.' });
        expect(passport).toMatchObject({ kind: 'location', name: 'Mill', aliases: ['Old Mill'] });
        expect(passport.tags).toBe('mill, river, wooden wheel');
    });

    it('fails as passports, saying whether the answer did not read or had nothing to draw', async () => {
        state.answer = 'Sorry, I cannot do that.';
        expect(await failure()).toMatchObject({
            code: 'passport-failed',
            params: { message: 'the answer was not valid JSON' },
        });
        state.answer = '{"passports": []}';
        expect(await failure()).toMatchObject({
            code: 'passport-failed',
            params: { message: 'the answer had no usable passports' },
        });
    });

    it('turns a failure of the language backend into a passport failure, with its reason', async () => {
        state.answer = new NaiError('translation-failed', 'none', { message: 'HTTP 429' });
        expect(await failure()).toMatchObject({ code: 'passport-failed', params: { message: 'HTTP 429' } });
        state.answer = new NaiError('aborted', 'none');
        expect((await failure()).code).toBe('aborted');
    });
});
