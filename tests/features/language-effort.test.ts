// v0.16.1: the language backend "profile" turns reasoning off for a plain Custom profile (Unquant) through
// custom_include_body, steps down none -> low -> nothing on "Bad Request", and leaves every other profile alone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    forgetAcceptedEfforts,
    isBadRequest,
    isPlainCustomProfile,
    withReasoningOff,
} from '../../src/features/language/effort';

const badRequest = (): Error => new Error('API request failed', { cause: new Error('Bad Request') });
const globals = globalThis as unknown as Record<string, unknown>;

describe('language backend: reasoning effort for a profile', () => {
    beforeEach(() => forgetAcceptedEfforts());
    afterEach(() => {
        delete globals['NANOVIA_API'];
        forgetAcceptedEfforts();
    });

    it('knows a plain Custom profile from OpenRouter and from a Nanovia connection', () => {
        expect(isPlainCustomProfile({ id: 'u', api: 'custom', model: 'deepseek-v4.1-flash-1017' })).toBe(true);
        expect(isPlainCustomProfile({ id: 'o', api: 'openrouter' })).toBe(false);
        expect(isPlainCustomProfile(undefined)).toBe(false);
        globals['NANOVIA_API'] = { version: 1, describeProfile: (id: string) => (id === 'n' ? {} : null) };
        expect(isPlainCustomProfile({ id: 'n', api: 'custom' })).toBe(false);
        expect(isPlainCustomProfile({ id: 'u', api: 'custom' })).toBe(true);
        globals['NANOVIA_API'] = {
            version: 1,
            describeProfile: () => {
                throw new Error('boom');
            },
        };
        expect(isPlainCustomProfile({ id: 'n', api: 'custom' })).toBe(true);
    });

    it('reads a Bad Request through the Connection Manager wrapper', () => {
        expect(isBadRequest(badRequest())).toBe(true);
        expect(isBadRequest(new Error('Too Many Requests'))).toBe(false);
        expect(isBadRequest({ error: { message: 'Reasoning is mandatory for this endpoint' } })).toBe(true);
    });

    it('sends reasoning_effort none in custom_include_body, nothing extra for other profiles', async () => {
        const sent: Record<string, unknown>[] = [];
        const send = async (extra: Record<string, unknown>): Promise<string> => {
            sent.push(extra);
            return 'ok';
        };
        await withReasoningOff({ id: 'u', api: 'custom', model: 'm' }, send);
        await withReasoningOff({ id: 'o', api: 'openrouter', model: 'm' }, send);
        expect(sent).toEqual([{ custom_include_body: 'reasoning_effort: none' }, {}]);
    });

    it('steps down none -> low -> nothing and remembers the accepted step', async () => {
        const sent: unknown[] = [];
        const profile = { id: 'u', api: 'custom', model: 'glm-5.3-flash' };
        const refuseAny = async (extra: Record<string, unknown>): Promise<string> => {
            sent.push(extra['custom_include_body']);
            if (extra['custom_include_body']) throw badRequest();
            return 'ok';
        };
        expect(await withReasoningOff(profile, refuseAny)).toBe('ok');
        expect(sent).toEqual(['reasoning_effort: none', 'reasoning_effort: low', undefined]);
        await withReasoningOff(profile, refuseAny);
        expect(sent.at(-1)).toBeUndefined();

        const lowOnly = { id: 'u', api: 'custom', model: 'kimi' };
        sent.length = 0;
        const refuseNone = async (extra: Record<string, unknown>): Promise<string> => {
            sent.push(extra['custom_include_body']);
            if (extra['custom_include_body'] === 'reasoning_effort: none') throw badRequest();
            return 'ok';
        };
        await withReasoningOff(lowOnly, refuseNone);
        await withReasoningOff(lowOnly, refuseNone);
        expect(sent).toEqual(['reasoning_effort: none', 'reasoning_effort: low', 'reasoning_effort: low']);
    });

    it('does not step down on other errors', async () => {
        let calls = 0;
        await expect(
            withReasoningOff({ id: 'u', api: 'custom', model: 'm' }, async () => {
                calls++;
                throw new Error('Too Many Requests');
            }),
        ).rejects.toThrow('Too Many Requests');
        expect(calls).toBe(1);
    });
});
