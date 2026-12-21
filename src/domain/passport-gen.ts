// Passports written by an LLM from a character card or a persona description (v0.8). Pure: the
// prompt, the JSON schema for Chat Completion and a forgiving parser of the answer.
import {
    defaultPassport,
    isFutanari,
    joinTags,
    moveExplicitAnatomy,
    newPassportId,
    PASSPORT_KINDS,
    PASSPORT_SLOTS,
    splitTags,
} from './passport';
import { mentionIndex } from './scene-assembly';
import species from '../data/species-words.json';
import type { Passport, PassportKind } from './passport';

export interface PassportSource {
    name: string;
    description: string;
    personality?: string;
    scenario?: string;
    firstMessage?: string;
}

const LIMITS = { description: 6000, personality: 1500, scenario: 1500, firstMessage: 2500 };

const FIELDS = ['base', 'hair', 'eyes', 'body', 'skin', 'clothing', 'accessories'] as const;

/**
 * What breaks a JSON answer on the way (0.16.2): a height with a bare inch mark ends the string early, and so does any
 * other double quote inside a value. Danbooru has no tag for a measure anyway.
 */
const VALUE_RULE =
    'Height and sizes are tags (tall, petite, large breasts), never numbers with units (feet, inches, cm). Never put a double quote character inside a value.';

const SYSTEM_CARD = [
    'You read a roleplay character card and write visual "passports" for an image generator (NovelAI, Danbooru tags).',
    'Answer only with JSON: {"passports": [...]}, one entry per thing that can be drawn. Every entry is an object that starts with "kind" and "name", then its fields: {"kind": "location", "name": "<its name>", "aliases": [], "tags": "<tags>"}.',
    '- kind "character": every person or creature whose appearance the text describes (the main character and the others). Fields: name, aliases (short names, nicknames, and the name written in Cyrillic as a Russian text would spell it), base (count tag and what they are: "1girl, elf, adult", "1boy, demon", "1other, slime girl"), hair, eyes, body (build, height, figure, notable features), skin, clothing (usual outfit), accessories, outfits (other named outfits as {"name","tags"}), nsfw (explicit body details only if the text gives them), negative (what must never be drawn for them).',
    '- kind "world": the setting as a whole. Fields: name (of the world or the setting; the card name when it has none), tags (era, technology, magic, overall look).',
    '- kind "location": a recurring named place. Fields: name, aliases, tags (how it looks).',
    '- kind "scenario": only when the card is a scenario or a narrator rather than one character. Fields: name, tags (the visual tags of the situation).',
    '- kind "object": an important item or vehicle. Fields: name, aliases, tags (how it looks).',
    `Rules: English Danbooru tags, lowercase, comma separated, spaces instead of underscores. Only what the text says or clearly implies, never invent (a species or race only when the text names it, never from a name, a title or the setting); leave a field empty when unknown. Explicit anatomy (genitals, nipples, the penis of a futanari) goes only to "nsfw"; a futanari is "1girl" in base and "futanari, penis" in nsfw. Keep names as written in the card. No quality, art style or colour palette tags (pastel colors, vibrant colors, muted colors, monochrome). clothing is ONE default outfit (what they wear most): one item per body part, one colour per item, never alternatives ("blue or grey coat"); every other outfit of the text goes to "outfits". ${VALUE_RULE}`,
].join('\n');

const SYSTEM_PERSONA = [
    "You read the description of the player's persona in a roleplay and write one visual passport for an image generator (NovelAI, Danbooru tags).",
    'Answer only with JSON: {"passports": [ one entry of kind "character" ]} with the fields name, aliases, base (count tag and what they are: "1girl, adult", "1boy, elf"), hair, eyes, body, skin, clothing, accessories, outfits ({"name","tags"}), nsfw (explicit body details only if given), negative.',
    `Rules: English Danbooru tags, lowercase, comma separated, spaces instead of underscores. Only what the text says or clearly implies, never invent (a species or race only when the text names it, never from a name, a title or the setting); leave a field empty when unknown. Explicit anatomy (genitals, nipples, the penis of a futanari) goes only to "nsfw"; a futanari is "1girl" in base and "futanari, penis" in nsfw. No quality, art style or colour palette tags (pastel colors, vibrant colors, muted colors, monochrome). clothing is ONE default outfit (what they wear most): one item per body part, one colour per item, never alternatives ("blue or grey coat"); every other outfit of the text goes to "outfits". ${VALUE_RULE}`,
].join('\n');

const SYSTEM_NPC = [
    'You read how a roleplay scene tracker describes a character right now, and the story card they come from, and write one visual passport for an image generator (NovelAI, Danbooru tags).',
    'Answer only with JSON: {"passports": [ one entry of kind "character" ]} with the fields name, aliases, base (count tag and what they are: "1girl, elf, adult", "1boy, orc"), hair, eyes, body, skin, clothing (what they wear in the tracker), accessories, outfits, nsfw (explicit body details only if given), negative.',
    'Permanent features (species, body, face, hair, eyes, skin) go to their fields; temporary states (wet, wounded, blushing) are left out.',
    'The story card describes the world and other characters: take from it only what it says about this character by name, never the traits of anyone else (race, hair, clothes).',
    `Rules: English Danbooru tags, lowercase, comma separated, spaces instead of underscores. Only what the texts say or clearly imply about this character, never invent (a species or race only when the text names it, never from a name, a title or the setting); leave a field empty when unknown. Explicit anatomy (genitals, nipples, the penis of a futanari) goes only to "nsfw"; a futanari is "1girl" in base and "futanari, penis" in nsfw. No quality, art style or colour palette tags (pastel colors, vibrant colors, muted colors, monochrome). clothing is ONE default outfit (what they wear most): one item per body part, one colour per item, never alternatives ("blue or grey coat"); every other outfit of the text goes to "outfits". ${VALUE_RULE}`,
].join('\n');

/** Kinds another extension can have a passport written for (v0.12, generatePassport). */
export const ENTRY_PASSPORT_KINDS = ['character', 'location', 'object', 'world'] as const;
export type EntryPassportKind = (typeof ENTRY_PASSPORT_KINDS)[number];

const ENTRY_THING: Record<EntryPassportKind, string> = {
    character: 'one person or creature',
    location: 'one place',
    object: 'one item or vehicle',
    world: 'the world of the story as a whole',
};

const ENTRY_FIELDS: Record<EntryPassportKind, string> = {
    character:
        'one entry of kind "character" with the fields name, aliases, base (count tag and what they are: "1girl, elf, adult", "1boy, orc", "1other, dragon"), hair, eyes, body, skin, clothing, accessories, outfits ({"name","tags"}), nsfw (explicit body details only if given), negative',
    location:
        'one entry of kind "location" with the fields name, aliases, tags (how the place looks: architecture or landscape, interior, materials, light, notable details; never people), negative',
    object: 'one entry of kind "object" with the fields name, aliases, tags (how it looks: shape, material, colours, notable details), negative',
    world: 'one entry of kind "world" with the fields name, aliases, tags (the setting as a whole: era, technology, magic, overall look), negative',
};

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
    ru: 'Russian',
    en: 'English',
    uk: 'Ukrainian',
    be: 'Belarusian',
    de: 'German',
    fr: 'French',
    es: 'Spanish',
    it: 'Italian',
    pt: 'Portuguese',
    pl: 'Polish',
    ja: 'Japanese',
    zh: 'Chinese',
    ko: 'Korean',
};

/** A language code ("ru", "ru-RU") as its English name; anything else as given. */
export function languageName(language: string): string {
    const value = language.trim();
    return LANGUAGE_NAMES[value.toLowerCase().split(/[-_]/)[0] ?? ''] ?? value;
}

/** System prompt for one passport of a lorebook entry (a person, place, item or the world). */
function entrySystem(kind: EntryPassportKind, language?: string): string {
    const spelled = language
        ? `the name as a ${languageName(language)} text spells it`
        : 'the name written in Cyrillic as a Russian text would spell it';
    const character = kind === 'character';
    return [
        `You read a lorebook entry of a roleplay about ${ENTRY_THING[kind]} and write one visual passport for an image generator (NovelAI, Danbooru tags).`,
        `Answer only with JSON: {"passports": [ ${ENTRY_FIELDS[kind]} ]}.`,
        `aliases: short names, nicknames and ${spelled}.`,
        character
            ? 'Permanent features go to their fields; temporary states (wet, wounded, blushing) are left out. Explicit anatomy (genitals, nipples, the penis of a futanari) goes only to "nsfw"; a futanari is "1girl" in base and "futanari, penis" in nsfw. clothing is ONE default outfit (what they wear most): one item per body part, one colour per item, never alternatives; every other outfit of the text goes to "outfits".'
            : 'Only what can be seen in a still picture: no names, history, sounds or smells.',
        `Rules: English Danbooru tags, lowercase, comma separated, spaces instead of underscores. Only what the text says or clearly implies, never invent (a species or race only when the text names it, never from a name, a title or the setting); leave a field empty when unknown. No quality, art style or colour palette tags (pastel colors, vibrant colors, muted colors, monochrome). ${VALUE_RULE}`,
    ].join('\n');
}

const str = { type: 'string' };
export const PASSPORT_GEN_SCHEMA = {
    name: 'nai_passports',
    description: 'Visual passports of the characters, world, locations, scenario and objects of a card',
    strict: false,
    value: {
        type: 'object',
        properties: {
            passports: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        kind: { type: 'string', enum: [...PASSPORT_KINDS] },
                        name: str,
                        aliases: { type: 'array', items: str },
                        ...Object.fromEntries(FIELDS.map((f) => [f, str])),
                        outfits: {
                            type: 'array',
                            items: { type: 'object', properties: { name: str, tags: str }, required: ['name', 'tags'] },
                        },
                        nsfw: str,
                        negative: str,
                        tags: str,
                    },
                    required: ['kind', 'name'],
                },
            },
        },
        required: ['passports'],
    },
};

function clip(text: string | undefined, max: number): string {
    const value = (text ?? '').trim();
    return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** `entry` (v0.12): one passport of a lorebook entry another extension asks for. */
export type PassportTarget = 'card' | 'persona' | 'npc' | 'entry';

const SYSTEMS: Record<Exclude<PassportTarget, 'entry'>, string> = {
    card: SYSTEM_CARD,
    persona: SYSTEM_PERSONA,
    npc: SYSTEM_NPC,
};
const LABELS: Record<PassportTarget, string> = { card: 'Card', persona: 'Persona', npc: 'Character', entry: 'Entry' };

export interface PassportGenOptions {
    /** What the passport of an entry describes (the "entry" target; a character by default). */
    kind?: EntryPassportKind;
    /**
     * Language of the story ("ru", "Russian"): the name as it spells it goes to the aliases. The "entry"
     * target, and since 0.15 the "persona" one (a persona another extension creates for a character).
     */
    language?: string;
}

/** The persona prompt; with a story language the aliases also get the name as that language spells it. */
function personaSystem(language?: string): string {
    if (!language?.trim()) return SYSTEM_PERSONA;
    const spelled = `the name as a ${languageName(language)} text spells it`;
    return `${SYSTEM_PERSONA}\naliases: short names, nicknames and ${spelled}.`;
}

/** System and user messages for a card, a persona, one character of a scene tracker or a lorebook entry. */
export function passportGenMessages(
    source: PassportSource,
    target: PassportTarget,
    options: PassportGenOptions = {},
): { system: string; user: string } {
    const system =
        target === 'entry'
            ? entrySystem(options.kind ?? 'character', options.language)
            : target === 'persona'
              ? personaSystem(options.language)
              : SYSTEMS[target];
    const parts = [
        `${LABELS[target]}: ${source.name}`,
        `${target === 'npc' ? 'Tracker' : 'Description'}:\n${clip(source.description, LIMITS.description)}`,
    ];
    if (source.personality?.trim()) parts.push(`Personality:\n${clip(source.personality, LIMITS.personality)}`);
    if (source.scenario?.trim())
        parts.push(
            `${target === 'npc' ? 'Story card' : 'Scenario'}:\n${clip(source.scenario, target === 'npc' ? LIMITS.description : LIMITS.scenario)}`,
        );
    if (source.firstMessage?.trim()) parts.push(`First message:\n${clip(source.firstMessage, LIMITS.firstMessage)}`);
    if ((target === 'entry' || target === 'persona') && options.language?.trim())
        parts.push(`Story language: ${languageName(options.language)}`);
    return { system, user: parts.join('\n\n') };
}

/** The first JSON value in a text (code fences, chatter around it). */
export function extractJson(text: string): unknown {
    const cleaned = text.replace(/```(?:json)?/gi, '').trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        // look for the outermost object or array
    }
    const start = cleaned.search(/[[{]/);
    if (start < 0) return null;
    const open = cleaned[start];
    const close = open === '{' ? '}' : ']';
    const end = cleaned.lastIndexOf(close);
    if (end <= start) return null;
    try {
        return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
        return null;
    }
}

const asText = (value: unknown): string =>
    typeof value === 'string'
        ? value
        : Array.isArray(value)
          ? value.filter((v) => typeof v === 'string').join(', ')
          : '';

/** Palette and quality words that belong to the art style, not to a passport. */
const STYLE_TAG =
    /^(?:(?:pastel|vibrant|muted|vivid|bright|dark|soft|warm|cool|earth|neutral|light) colou?rs?|colou?rful|monochrome|limited palette|masterpiece|best quality|high quality|amazing quality|very aesthetic|absurdres|highres)$/i;

/** A measure the text gave (5'7, 170 cm, 120 lbs, 5 ft 7 in): Danbooru has no tag for it (0.16.2). */
const MEASURE_TAG =
    /^\d+(?:[.,]\d+)?\s*(?:'\s*\d{0,2}\s*"?|(?:cm|mm|m|kg|lbs?|pounds?|ft|feet|foot|in|inch|inches)\b.*)$/i;

/** Danbooru tags as NovelAI reads them: spaces, not underscores; duplicates, style words and measures dropped. */
function tags(value: unknown): string {
    return joinTags(
        splitTags(asText(value).replace(/_/g, ' '))
            .filter((tag) => !STYLE_TAG.test(tag) && !MEASURE_TAG.test(tag))
            .join(', '),
    );
}

/** The list of an answer: `{"passports": [...]}` or a bare array; null when it is neither. */
function listOf(data: unknown): unknown[] | null {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object' && Array.isArray((data as { passports?: unknown }).passports)) {
        return (data as { passports: unknown[] }).passports;
    }
    return null;
}

/**
 * Two ways a model breaks the JSON of a passport answer (seen with DeepSeek V4.1 Flash, 0.16.2), mended: a kind written
 * as a key (`{"kind": "world": "..."}`; what follows is the name, or the tags when it is a list) and a height with a
 * bare inch mark (`"5'7", hourglass figure"`), which ends the string early. Meant for an answer that does not parse.
 */
export function repairPassportJson(text: string): string {
    return text
        .replace(/"kind"\s*:\s*"(\w+)"\s*:\s*"(name|aliases|tags)"\s*:/g, '"kind": "$1", "$2":')
        .replace(
            /"kind"\s*:\s*"(\w+)"\s*:\s*"([^"]*)"/g,
            (_match, kind: string, value: string) =>
                `"kind": "${kind}", "${value.includes(',') ? 'tags' : 'name'}": "${value}"`,
        )
        .replace(/(\d)'(\d{1,2})"\s*,\s*"(?![^",]*"\s*:)/g, "$1'$2, ")
        .replace(/(\d)'(\d{1,2})"(?=\s*,\s*[^\s"])/g, "$1'$2");
}

/**
 * The entries of an answer that does not parse as a whole, one by one: each top-level `{...}` of its list (braces
 * counted, since a broken string cannot be trusted), read alone and mended when needed. A broken entry is lost, not the
 * answer.
 */
function salvageEntries(text: string): unknown[] {
    const key = text.indexOf('"passports"');
    const open = key >= 0 ? text.indexOf('[', key) : -1;
    const entries: unknown[] = [];
    let depth = 0;
    let start = -1;
    for (let i = open >= 0 ? open + 1 : 0; i < text.length; i++) {
        const char = text[i];
        if (char === '{') {
            if (depth === 0) start = i;
            depth++;
        } else if (char === '}' && depth > 0) {
            depth--;
            if (depth === 0) {
                const piece = text.slice(start, i + 1);
                const entry = parseOrNull(piece) ?? parseOrNull(repairPassportJson(piece));
                if (entry && typeof entry === 'object' && !Array.isArray(entry)) entries.push(entry);
            }
        }
    }
    return entries;
}

function parseOrNull(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/**
 * The entries of a passport answer (text or parsed JSON): the whole answer, else the mended one, else what can be
 * read of it entry by entry; null when nothing reads.
 */
export function passportEntries(raw: unknown): unknown[] | null {
    if (typeof raw !== 'string') return listOf(raw);
    const whole = listOf(extractJson(raw)) ?? listOf(extractJson(repairPassportJson(raw)));
    if (whole) return whole;
    const pieces = salvageEntries(raw.replace(/```(?:json)?/gi, ''));
    return pieces.length ? pieces : null;
}

/**
 * Passports from the answer; entries without a name or anything visual are dropped. An entry without a
 * known kind is `defaultKind`; the fallback name goes to an unnamed entry of that kind, and to an unnamed
 * world or scenario (one per card). A broken answer is read as far as it goes (passportEntries).
 */
export function parseGeneratedPassports(
    raw: unknown,
    fallbackName = '',
    defaultKind: PassportKind = 'character',
): Passport[] {
    const list = passportEntries(raw) ?? [];
    const result: Passport[] = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const kind = (PASSPORT_KINDS as readonly string[]).includes(String(o.kind))
            ? (o.kind as PassportKind)
            : defaultKind;
        const unnamed = kind === defaultKind || kind === 'world' || kind === 'scenario';
        const name = asText(o.name).trim() || (unnamed ? fallbackName : '');
        if (!name) continue;
        const passport = defaultPassport(kind, name, newPassportId());
        passport.aliases = (Array.isArray(o.aliases) ? o.aliases.map(asText) : asText(o.aliases).split(','))
            .map((a) => a.trim())
            .filter((a) => a && a.toLowerCase() !== name.toLowerCase());
        if (kind === 'character') {
            for (const field of FIELDS) passport.slots[field] = tags(o[field]);
            passport.outfits = (Array.isArray(o.outfits) ? o.outfits : [])
                .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
                .map((x) => ({ name: asText(x.name).trim(), tags: tags(x.tags) }))
                .filter((x) => x.name && x.tags);
            passport.nsfw = { enabled: false, tags: tags(o.nsfw) };
            moveExplicitAnatomy(passport);
            // A futanari is drawn wrong without the layer: it is on (still only in explicit scenes).
            if (isFutanari(passport)) passport.nsfw.enabled = true;
            // Only named outfits: the first one is worn by default.
            if (!passport.slots.clothing && passport.outfits[0]) passport.activeOutfit = passport.outfits[0].name;
        } else {
            passport.tags = tags(o.tags);
        }
        passport.negative = tags(o.negative);
        const visual =
            kind === 'character'
                ? PASSPORT_SLOTS.some((slot) => passport.slots[slot]) || passport.outfits.length > 0
                : passport.tags !== '';
        if (visual) result.push(passport);
    }
    return result;
}

/** Sentences of a text that name a character (any spelling the name matcher accepts), joined. */
export function sentencesNaming(text: string, names: readonly string[]): string {
    return text
        .split(/(?<=[.!?…])\s+|\n+/)
        .filter((sentence) => sentence.trim() && mentionIndex(sentence, names) >= 0)
        .join(' ')
        .trim();
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Species tags the source text never mentions (v0.9.7): a language model sometimes makes a noble
 * of a fantasy-sounding country an elf. Tags of a species stay when the text names it anywhere.
 */
export function withoutUnstatedSpecies(passports: Passport[], sourceText: string): Passport[] {
    const unstated = new Set<string>();
    for (const entry of species) {
        const stated = new RegExp(`(^|[^\\p{L}])(${entry.evidence.map(escapeRe).join('|')})`, 'iu').test(sourceText);
        if (!stated) for (const tag of entry.tags) unstated.add(tag);
    }
    const keep = (text: string) =>
        splitTags(text)
            .filter((tag) => !unstated.has(tag.toLowerCase()))
            .join(', ');
    for (const passport of passports) {
        if (passport.kind !== 'character') continue;
        for (const slot of PASSPORT_SLOTS) passport.slots[slot] = keep(passport.slots[slot]);
        passport.outfits = passport.outfits.map((o) => ({ ...o, tags: keep(o.tags) }));
    }
    return passports;
}
