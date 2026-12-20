// Reasoning effort for the language backend "profile" (v0.16.1). Requests go through a connection profile without
// its preset (includePreset: false), so a reasoning model thinks at its provider's default and a short JSON answer
// (an interpretation, a passport) may be spent on thoughts. A plain Custom profile (an OpenAI-compatible endpoint
// such as Unquant, not a Nanovia connection) is told "none" through custom_include_body: SillyTavern 1.19 drops
// reasoning_effort for the Custom source unless the model is one of OpenAI's reasoning models, and merges
// custom_include_body (YAML) into the body it sends. Refused ("Bad Request"), the effort steps down
// none -> low -> nothing (the provider's default) and the accepted step is remembered for the session, as in
// Maestro 1.35.1. Every other profile is sent exactly as before.

interface ProfileLike {
    id?: unknown;
    api?: unknown;
    model?: unknown;
}

const LADDER: readonly (string | null)[] = ['none', 'low', null];
const accepted = new Map<string, number>();

/** Nanovia's connections are Custom profiles too, but Nanovia maps reasoning itself (NANOVIA_API v1). */
function nanoviaDescribes(id: string): boolean {
    const api = (globalThis as Record<string, unknown>)['NANOVIA_API'];
    if (!api || typeof api !== 'object') return false;
    const { version, describeProfile } = api as { version?: unknown; describeProfile?: unknown };
    if (version !== 1 || typeof describeProfile !== 'function') return false;
    try {
        return (describeProfile as (profileId: string) => unknown).call(api, id) != null;
    } catch {
        return false;
    }
}

export function isPlainCustomProfile(profile: ProfileLike | null | undefined): boolean {
    if (!profile || profile.api !== 'custom') return false;
    return !(typeof profile.id === 'string' && nanoviaDescribes(profile.id));
}

/** SillyTavern passes on only the status text; the Connection Manager wraps it once more (cause). */
export function isBadRequest(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 5 && current !== null && current !== undefined; depth++) {
        const text =
            typeof current === 'string'
                ? current
                : String(
                      (current as { message?: unknown; error?: { message?: unknown } }).error?.message ??
                          (current as { message?: unknown }).message ??
                          '',
                  );
        if (/^bad request$/i.test(text.trim()) || /reasoning\b.*\b(mandatory|cannot be disabled|always)/i.test(text)) {
            return true;
        }
        if (typeof current !== 'object') break;
        current = (current as { cause?: unknown }).cause;
    }
    return false;
}

/**
 * Sends through `send`, adding the effort for a plain Custom profile (see above). `send` gets the extra override
 * fields to merge into its overridePayload ({} for any other profile, and for the last step of the ladder).
 */
export async function withReasoningOff<T>(
    profile: ProfileLike | null | undefined,
    send: (extra: Record<string, unknown>) => Promise<T>,
): Promise<T> {
    if (!isPlainCustomProfile(profile)) return await send({});
    const key = `${String(profile?.id ?? '')}\u0000${String(profile?.model ?? '')}`;
    let step = Math.min(accepted.get(key) ?? 0, LADDER.length - 1);
    for (;;) {
        const effort = LADDER[step];
        try {
            const result = await send(effort ? { custom_include_body: `reasoning_effort: ${effort}` } : {});
            accepted.set(key, step);
            return result;
        } catch (error) {
            if (step >= LADDER.length - 1 || !isBadRequest(error)) throw error;
            step += 1;
        }
    }
}

/** Tests: forget the accepted steps. */
export function forgetAcceptedEfforts(): void {
    accepted.clear();
}
