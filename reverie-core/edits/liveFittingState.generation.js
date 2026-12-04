
  reverieDropStaleDogmaCaches();
  if (!cachedNormalizedTypeAttributeMaps) {
    cachedNormalizedTypeAttributeMaps = new Map();
  }
  return cachedNormalizedTypeAttributeMaps;
}

// Reverie hook point (reverie-core): the composed type layer can change the
// dogma tables while the server runs (a client patched after the server
// started), and a new generation drops every memo this file keeps over them, so
// the next lookup reads the reshaped tables.
const REVERIE_TYPE_LAYER_GENERATION = Symbol.for("reverie.typeLayer.generation");
let reverieDogmaGeneration = 0;
function reverieDropStaleDogmaCaches() {
  const generation = globalThis[REVERIE_TYPE_LAYER_GENERATION] || 0;
  if (generation === reverieDogmaGeneration) {
    return;
  }
  reverieDogmaGeneration = generation;
  cachedDogmaLookups = null;
  cachedNormalizedTypeAttributeMaps = null;
  cachedTypeEffectRecords = null;
  cachedRequiredSkillTypeIDsByTypeID = null;
  cachedTypeHasEffectNameByKey = null;
  cachedSkillEffectiveAttributes = null;
  cachedSkillLevelShipBonusScalers = null;
}

function ensureTypeEffectRecordCache() {
  reverieDropStaleDogmaCaches();
  if (!cachedTypeEffectRecords) {
    cachedTypeEffectRecords = new Map();
  }
  return cachedTypeEffectRecords;
}

