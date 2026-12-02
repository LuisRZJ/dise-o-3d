function fields(obj, keys) {
  const out = {};
  for (const key of keys.split(" ")) {
    const v = obj?.[key];
    if (
      (typeof v === "string" && v.length <= 2048) ||
      typeof v === "boolean" ||
      Number.isFinite(v)
    )
      out[key] = v;
  }
  return out;
}
export function preferences(config) {
  if (!config) return null;
  return {
    activeProvider:
      config.activeProvider === "openrouter" ? "openrouter" : "google",
    providers: {
      google: fields(config.providers?.google, "model lastValidated"),
      openrouter: fields(config.providers?.openrouter, "model lastValidated"),
    },
    execution: fields(
      config.execution,
      "mode maxIterations maxRequestsPerMinute rpm minDelayMs autoRetry429 historyExchanges slidingWindow temperature",
    ),
  };
}
export function project(doc) {
  if (!Array.isArray(doc?.voxels) || doc.voxels.length > 150000)
    throw new Error("Cantidad de piezas inválida.");
  if (
    doc.name !== undefined &&
    (typeof doc.name !== "string" || doc.name.length > 2048)
  )
    throw new Error("Nombre de proyecto inválido.");
  const voxels = doc.voxels.map((v) => {
    if (!v || typeof v !== "object") throw new Error("Pieza inválida.");
    const piece = fields(
      v,
      "id shape anchor x y z c m r mt o e color material roughness metalness opacity emissive",
    );
    for (const key of ["c", "color"]) {
      if (
        piece[key] !== undefined &&
        (typeof piece[key] !== "string" || !/^#[a-f0-9]{6}$/i.test(piece[key]))
      )
        throw new Error("Color inválido.");
    }
    for (const key of [
      "x",
      "y",
      "z",
      "r",
      "mt",
      "o",
      "e",
      "roughness",
      "metalness",
      "opacity",
      "emissive",
    ]) {
      if (
        piece[key] !== undefined &&
        (!Number.isFinite(Number(piece[key])) ||
          Math.abs(Number(piece[key])) > 1e7)
      )
        throw new Error("Propiedad de pieza inválida.");
    }
    for (const key of ["pos", "size", "rot"]) {
      if (v[key] === undefined) continue;
      if (
        !Array.isArray(v[key]) ||
        v[key].length !== 3 ||
        !v[key].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7)
      )
        throw new Error("Transformación inválida.");
      piece[key] = [...v[key]];
    }
    return piece;
  });
  const palette = (doc.palette || []).slice(0, 24);
  if (
    !Array.isArray(palette) ||
    !palette.every((c) => typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c))
  )
    throw new Error("Paleta inválida.");
  return {
    ...fields(doc, "id name createdAt updatedAt contentHash format"),
    voxelCount: voxels.length,
    voxels,
    palette,
  };
}
export function workspace(doc) {
  if (!Array.isArray(doc?.projects) || doc.projects.length > 1000)
    throw new Error("Biblioteca inválida.");
  const ids = new Set();
  for (const p of doc.projects) {
    if (
      typeof p?.id !== "string" ||
      !p.id ||
      p.id.length > 2048 ||
      typeof p.name !== "string" ||
      !p.name.trim() ||
      ids.has(p.id)
    )
      throw new Error("Identidad de proyecto inválida.");
    ids.add(p.id);
  }
  const sp = doc.studioPreferences;
  return {
    ...fields(doc, "app exportedAt updatedAt activeProjectId"),
    schemaVersion: 1,
    projects: doc.projects.map(project),
    aiConfig: preferences(doc.aiConfig),
    studioPreferences: sp
      ? {
          ...fields(sp, "cameraMode freeLookStyle isDarkTheme"),
          settings: fields(
            sp.settings,
            "sunAzimuth sunElevation sunIntensity showGrid showEdges enableShadows enableAO enableBloom transparentPng",
          ),
        }
      : null,
  };
}
