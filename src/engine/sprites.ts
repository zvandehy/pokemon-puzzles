const SHOWDOWN_GEN5_SPRITE_BASE = 'https://play.pokemonshowdown.com/sprites/gen5';
const SHOWDOWN_GEN5_BACK_BASE = 'https://play.pokemonshowdown.com/sprites/gen5-back';

const SPRITE_SLUG_OVERRIDES: Record<string, string> = {
  'Landorus-I': 'landorus',
  'Landorus-T': 'landorus-therian',
  'Thundurus-T': 'thundurus-therian',
  'Tornadus-T': 'tornadus-therian',
  'Urshifu-Single-Strike': 'urshifu',
  'Urshifu-Rapid-Strike': 'urshifu-rapidstrike',
  'Paldean Tauros': 'tauros-paldeacombat',
  'Black Kyurem': 'kyurem-black',
  'White Kyurem': 'kyurem-white',
  'Mega Charizard X': 'charizard-megax',
  'Mega Charizard Y': 'charizard-megay',
  'Mega Mewtwo X': 'mewtwo-megax',
  'Mega Mewtwo Y': 'mewtwo-megay',
};

const HYPHENATED_BASE_SPECIES = new Set([
  'Ho-Oh',
  'Porygon-Z',
  'Chi-Yu',
  'Chien-Pao',
  'Ting-Lu',
  'Wo-Chien',
  'Kommo-o',
]);

function alphanumericLower(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Map a Pokémon display name to its Pokémon Showdown Gen 5 sprite slug. */
export function getPokemonSpriteSlug(displayName: string): string {
  const s = displayName.trim();
  const override = SPRITE_SLUG_OVERRIDES[s];
  if (override) return override;

  if (s.startsWith('Alolan ')) {
    return `${alphanumericLower(s.slice('Alolan '.length))}-alola`;
  }
  if (s.startsWith('Galarian ')) {
    return `${alphanumericLower(s.slice('Galarian '.length))}-galar`;
  }
  if (s.startsWith('Hisuian ')) {
    return `${alphanumericLower(s.slice('Hisuian '.length))}-hisui`;
  }
  if (s.startsWith('Mega ')) {
    return `${alphanumericLower(s.slice('Mega '.length))}-mega`;
  }

  if (HYPHENATED_BASE_SPECIES.has(s)) {
    return alphanumericLower(s);
  }

  const hyphenIdx = s.indexOf('-');
  if (hyphenIdx !== -1) {
    const base = s.slice(0, hyphenIdx);
    const form = s.slice(hyphenIdx + 1);
    return `${alphanumericLower(base)}-${alphanumericLower(form)}`;
  }

  return alphanumericLower(s);
}

/** Return the Pokémon Showdown Gen 5 front sprite URL for a Pokémon display name. */
export function getPokemonSpriteUrl(displayName: string): string {
  return `${SHOWDOWN_GEN5_SPRITE_BASE}/${getPokemonSpriteSlug(displayName)}.png`;
}

/** Return the Pokémon Showdown Gen 5 back sprite URL for a Pokémon display name. */
export function getPokemonBackSpriteUrl(displayName: string): string {
  return `${SHOWDOWN_GEN5_BACK_BASE}/${getPokemonSpriteSlug(displayName)}.png`;
}

/** Render a `.poke-chip` badge containing a sprite image and escaped Pokémon name. */
export function renderPokeChip(
  displayName: string,
  escapeHtml: (s: string) => string
): string {
  const url = escapeHtml(getPokemonSpriteUrl(displayName));
  return `<span class="poke-chip"><img class="poke-sprite" src="${url}" alt="" width="28" height="28" loading="lazy" decoding="async" onerror="this.remove()" /><span>${escapeHtml(displayName)}</span></span>`;
}
