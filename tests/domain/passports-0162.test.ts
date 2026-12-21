// Passport answers a weak model breaks (0.16.2). The three shapes below are those DeepSeek V4.1 Flash wrote on a real
// card: a kind written as a key ({"kind": "world": "..."}), a height with a bare inch mark that ends the string early
// ("5'7", ...), and both at once. The answer is mended and, failing that, read entry by entry, so one broken entry
// never loses the others; the prompts ask for the shape and for no measures.
import { describe, expect, it } from 'vitest';
import {
    parseGeneratedPassports,
    passportEntries,
    passportGenMessages,
    repairPassportJson,
    type Passport,
} from '../../src/domain';

/** A kind written as a key: the world gets a list where its name should be, the place and the item their names. */
const KIND_AS_KEY =
    '{"passports": [{"kind": "character", "name": "Lira", "base": "1girl, adult", "hair": "red hair, long hair", "body": "tall, slim", "outfits": [{"name": "gym outfit", "tags": "crop top, leggings"}]}, ' +
    '{"kind": "character", "name": "Tomas", "base": "1boy", "clothing": "grey coat"}, ' +
    '{"kind": "world": "modern day, city, social media", "tags": "modern day, city, social media"}, ' +
    '{"kind": "location": "Lira\'s room", "tags": "bedroom, floor-length mirror"}, ' +
    '{"kind": "object": "silver locket", "tags": "silver locket, chain"}]}';

/** A height with a bare inch mark: the string ends after 5'7 and the rest of the body runs on as bare text. */
const INCH_MARK =
    '{"passports": [{"kind": "character", "name": "Lira", "base": "1girl, adult", "hair": "red hair", "body": "5\'7", hourglass figure, long legs", "skin": "", "clothing": "black dress"}, ' +
    '{"kind": "location", "name": "Lira\'s room", "tags": "bedroom"}]}';

/** Both: the inch mark followed by a new quoted string, and kinds written as keys before "tags". */
const BOTH =
    '{"passports": [{"kind": "character", "name": "Lira", "base": "1girl", "body": "slim, 5\'7", "tall, long legs", "skin": "pale skin"}, ' +
    '{"kind": "world": "tags": "modern day, city"}, ' +
    '{"kind": "location": "tags": "bedroom, mirror"}, ' +
    '{"kind": "object", "name": "silver locket", "tags": "silver locket"}]}';

const brief = (list: Passport[]) =>
    list.map((p) => `${p.kind}:${p.name}:${p.kind === 'character' ? p.slots.body : p.tags}`);

describe('a broken passport answer', () => {
    it('is not valid JSON as the model wrote it', () => {
        for (const answer of [KIND_AS_KEY, INCH_MARK, BOTH]) expect(() => JSON.parse(answer)).toThrow();
    });

    it('reads when the kind was written as a key', () => {
        expect(brief(parseGeneratedPassports(KIND_AS_KEY, 'Lira'))).toEqual([
            'character:Lira:tall, slim',
            'character:Tomas:',
            // No name of its own: the card's, as for the main character.
            'world:Lira:modern day, city, social media',
            "location:Lira's room:bedroom, floor-length mirror",
            'object:silver locket:silver locket, chain',
        ]);
    });

    it('reads when a height ended a string early, and drops the measure itself', () => {
        expect(brief(parseGeneratedPassports(INCH_MARK, 'Lira'))).toEqual([
            'character:Lira:hourglass figure, long legs',
            "location:Lira's room:bedroom",
        ]);
        // A place without a name is not one the text names: still dropped.
        expect(brief(parseGeneratedPassports(BOTH, 'Lira'))).toEqual([
            'character:Lira:slim, tall, long legs',
            'world:Lira:modern day, city',
            'object:silver locket:silver locket',
        ]);
    });

    it('loses only the entry it cannot mend, and keeps what came before a cut-off', () => {
        const hopeless =
            '{"passports": [{"kind": "character", "name": "Lira", "hair": "red hair"}, ' +
            '{"kind": "object", "name": "locket" "tags": "silver"}, ' +
            '{"kind": "location", "name": "Mill", "tags": "old mill"}';
        expect(parseGeneratedPassports(hopeless, 'Lira').map((p) => p.name)).toEqual(['Lira', 'Mill']);
        const cut = '```json\n{"passports": [{"kind": "character", "name": "Lira", "hair": "red hair"}, {"kind": "loca';
        expect(parseGeneratedPassports(cut, 'Lira').map((p) => p.name)).toEqual(['Lira']);
    });

    it('tells an answer that does not read from one with nothing to draw', () => {
        expect(passportEntries('I cannot help with that.')).toBeNull();
        expect(passportEntries('{"passports": []}')).toEqual([]);
        expect(passportEntries({ passports: [{ name: 'x' }] })).toEqual([{ name: 'x' }]);
        expect(passportEntries({ nothing: true })).toBeNull();
    });

    it('mends only the two shapes and leaves valid text as it was', () => {
        expect(JSON.parse(repairPassportJson('{"kind": "world": "Old Empire", "tags": "medieval"}'))).toEqual({
            kind: 'world',
            name: 'Old Empire',
            tags: 'medieval',
        });
        const valid = '{"kind": "character", "name": "Lira", "body": "tall, 5\'7\\"", "skin": "pale skin"}';
        expect(JSON.parse(repairPassportJson(valid))).toEqual(JSON.parse(valid));
        // A height closing the string right before the next field is valid JSON already: not touched.
        const closing = '{"body": "tall, 5\'7", "skin": ""}';
        expect(repairPassportJson(closing)).toBe(closing);
    });

    it('drops measures from tags, keeps count tags', () => {
        const [p] = parseGeneratedPassports(
            { passports: [{ name: 'Lira', base: '1girl, 2girls', body: "5'7, 170 cm, 5 ft 7 in, 120 lbs, tall" }] },
            'Lira',
        );
        expect(p!.slots.base).toBe('1girl, 2girls');
        expect(p!.slots.body).toBe('tall');
    });
});

describe('the passport prompts', () => {
    const systems = [
        passportGenMessages({ name: 'Lira', description: 'x' }, 'card').system,
        passportGenMessages({ name: 'Lira', description: 'x' }, 'persona').system,
        passportGenMessages({ name: 'Lira', description: 'x' }, 'npc').system,
        ...(['character', 'location', 'object', 'world'] as const).map(
            (kind) => passportGenMessages({ name: 'Lira', description: 'x' }, 'entry', { kind }).system,
        ),
    ];

    it('ask for tags instead of measures and for no double quote inside a value', () => {
        for (const system of systems) {
            expect(system).toContain('never numbers with units');
            expect(system).toContain('Never put a double quote character inside a value');
        }
    });

    it('show a card answer the shape of an entry: kind and name first, for every kind', () => {
        const [card] = systems;
        expect(card).toContain('{"kind": "location", "name": "<its name>", "aliases": [], "tags": "<tags>"}');
        for (const kind of ['world', 'location', 'scenario', 'object']) {
            expect(card).toMatch(new RegExp(`- kind "${kind}": [^\\n]*Fields: name`));
        }
    });
});
