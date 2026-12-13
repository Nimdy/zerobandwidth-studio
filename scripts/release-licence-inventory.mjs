/**
 * Release-time licence inventory for a public candidate.
 *
 * Reads the checked-in source of truth, `docs/public-release-provenance.json`,
 * checks it against the exact tree being exported, and renders the notices the
 * candidate carries:
 *
 *   third-party-licenses/PROVENANCE.json   every third-party file, its licence,
 *                                          upstream, relation and SHA-256
 *   templates/LICENSES.md                  per-template licence and the
 *                                          modification notice the MIT and LTX
 *                                          terms ask for (templates are
 *                                          hash-pinned, so no in-file header)
 *   comfy-nodes/LICENSE                    the node packs' licence, in the parent
 *                                          folder: pack_hash.py hashes every
 *                                          file inside a pack
 *   <folder>/README.md                     machine-generated media disclosures
 *
 * These files exist only in the candidate. Nothing is written into the private
 * repository and no development test or gate calls this; the candidate builder
 * runs it at release time and fails closed on any finding. It never reads the
 * owner's own licence files (LICENSE, LICENSING.md, ...): it only notes whether
 * LICENSE is present.
 */

import { createHash } from "node:crypto";

export const PROVENANCE_SOURCE_SCHEMA = "zerobandwidth-public-release-provenance/v1";
export const PROVENANCE_TABLE_SCHEMA = "zerobandwidth-public-provenance/v1";
export const HOLDER_PLACEHOLDER = "[copyright holder: pending owner decision D1]";

const HEX40 = /^[a-f0-9]{40}$/u;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Git's blob id for these bytes, so a retained licence text can be compared with its upstream blob. */
export function gitBlobId(bytes) {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function upstreamLine(upstream) {
  if (!upstream) return "built in this repository";
  const revision = upstream.revision ? `@${upstream.revision.slice(0, 12)}` : " (revision not recorded)";
  return `${upstream.repository}${revision}, ${upstream.path}`;
}

function sortedObject(value) {
  if (Array.isArray(value)) return value.map(sortedObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortedObject(value[key])]));
}

/**
 * @param {object} input
 * @param {object} input.provenance   parsed docs/public-release-provenance.json from the exported commit
 * @param {object} input.policySource parsed release-tree policy from the exported commit (for its licenceIds cross-check)
 * @param {Map<string, {classification: string, sha256: string, byteLength: number}>} input.included
 * @param {(path: string) => Buffer} input.read   bytes of an included path
 * @param {{ commit: string, provenancePath: string, provenanceSha256: string, policyId: string, policySha256: string }} input.identity
 * @returns {{ files: {path: string, bytes: Buffer}[], errors: object[], pending: object[] }}
 */
export function buildLicenceInventory({ provenance, policySource, included, read, identity }) {
  const errors = [];
  const pending = [];
  const error = (code, message, extra = {}) => errors.push({ code, message, ...extra });

  if (!provenance || provenance.schema !== PROVENANCE_SOURCE_SCHEMA) {
    error("provenance-schema", `The provenance source must have schema ${PROVENANCE_SOURCE_SCHEMA}.`);
    return { files: [], errors, pending };
  }

  // The copyright holder: a recorded owner decision or nothing. Never inferred.
  const holderRecord = provenance.copyrightHolder ?? {};
  const holder = nonEmptyString(holderRecord.value) ? holderRecord.value.trim() : null;
  if (!holder) {
    pending.push({ decision: holderRecord.decision ?? "D1", code: "copyright-holder", message: "No copyright holder is recorded; the notices carry a visible placeholder and a release candidate is refused." });
  } else if (holderRecord.ownership?.status !== "confirmed" || !nonEmptyString(holderRecord.ownership?.confirmedAt)) {
    // Naming a holder is not the holder owning the code: the notices would claim
    // rights the holder may not have until the owner confirms the signed transfer.
    pending.push({ decision: holderRecord.decision ?? "D1", code: "copyright-ownership", message: `${holder} is named as the holder, but the owner has not confirmed that it owns the code (a signed assignment or an existing written transfer); a release candidate is refused.` });
  }
  const holderText = holder ?? HOLDER_PLACEHOLDER;

  const licences = provenance.licences ?? {};
  const usedLicences = new Set();
  const useLicence = (id, where) => {
    if (!licences[id]) {
      error("unknown-licence", `${where} names licence ${String(id)}, which the provenance source does not define.`);
      return false;
    }
    usedLicences.add(id);
    return true;
  };
  const requireEvidence = (evidence, where) => {
    if (!Array.isArray(evidence) || evidence.length === 0 || evidence.some((item) => !nonEmptyString(item))) {
      error("missing-evidence", `${where} cites no evidence; every provenance row needs at least one source citation.`);
    }
  };

  // Templates: every exported templates/*.json exactly once, and nothing else.
  const families = provenance.templates?.families ?? {};
  const fileFamilies = provenance.templates?.files ?? {};
  const exportedTemplates = [...included.keys()].filter((path) => /^templates\/[^/]+\.json$/u.test(path)).sort();
  const mappedTemplates = Object.keys(fileFamilies).map((name) => `templates/${name}`);
  for (const path of exportedTemplates) {
    if (!(path.slice("templates/".length) in fileFamilies)) error("unmapped-template", `${path} has no provenance row.`, { path });
  }
  for (const path of mappedTemplates) {
    if (!included.has(path)) error("stale-template-row", `The provenance source maps ${path}, which this candidate does not contain.`, { path });
  }
  for (const [familyId, family] of Object.entries(families)) {
    const where = `Template family ${familyId}`;
    useLicence(family.licence, where);
    for (const attribution of family.attributions ?? []) useLicence(attribution, `${where} attribution`);
    requireEvidence(family.evidence, where);
    if (!nonEmptyString(family.relation)) error("missing-relation", `${where} does not say how its files relate to the upstream.`);
    if (family.upstream && (!nonEmptyString(family.upstream.repository) || !nonEmptyString(family.upstream.path))) {
      error("incomplete-upstream", `${where} names an upstream without a repository and path.`);
    }
    if (family.upstream && family.upstream.revision !== null && !nonEmptyString(family.upstream.revision)) {
      error("incomplete-upstream", `${where} upstream revision must be a revision or null with a revisionNote.`);
    }
    if (family.upstream && family.upstream.revision === null && !nonEmptyString(family.upstream.revisionNote)) {
      error("incomplete-upstream", `${where} records no upstream revision and no note saying why.`);
    }
    if (family.flag) {
      const members = Object.entries(fileFamilies).filter(([, id]) => id === familyId).map(([name]) => `templates/${name}`).filter((path) => included.has(path));
      if (members.length > 0) pending.push({ decision: family.flag.decision, code: "template-family-flag", message: `${familyId}: ${family.flag.why}`, paths: members });
    }
  }
  const templateRows = [];
  for (const path of exportedTemplates) {
    const name = path.slice("templates/".length);
    const familyId = fileFamilies[name];
    if (familyId === undefined) continue;
    const family = families[familyId];
    if (!family) {
      error("unknown-template-family", `${path} names family ${String(familyId)}, which is not defined.`, { path });
      continue;
    }
    // The policy's licence class for this file must agree with its lineage.
    const entry = included.get(path);
    const classIds = policySource?.classifications?.[entry.classification]?.licenceIds;
    if (!Array.isArray(classIds) || !classIds.includes(family.licence)) {
      error("policy-licence-mismatch", `${path} is in policy class ${entry.classification}, whose licenceIds (${JSON.stringify(classIds ?? null)}) do not include its lineage licence ${family.licence}.`, { path });
    }
    templateRows.push({ path, sha256: entry.sha256, byteLength: entry.byteLength, family: familyId, licence: family.licence, attributions: family.attributions ?? [] });
  }

  // Components: code fragments, fixtures and licence texts with third-party terms.
  const componentRows = [];
  for (const [index, component] of (provenance.components ?? []).entries()) {
    const where = `Component ${index} (${(component.paths ?? []).join(", ")})`;
    useLicence(component.licence, where);
    requireEvidence(component.evidence, where);
    if (!nonEmptyString(component.relation)) error("missing-relation", `${where} does not say how it relates to the upstream.`);
    const files = [];
    for (const declared of component.paths ?? []) {
      const matches = declared.endsWith("/")
        ? [...included.keys()].filter((path) => path.startsWith(declared)).sort()
        : included.has(declared) ? [declared] : [];
      if (matches.length === 0) error("stale-component-row", `${where} names ${declared}, which this candidate does not contain.`, { path: declared });
      for (const path of matches) files.push({ path, sha256: included.get(path).sha256 });
    }
    componentRows.push({ paths: component.paths, files, licence: component.licence, upstream: component.upstream ?? null, relation: component.relation, evidence: component.evidence });
  }

  // Generated files: names that the tree must not already hold.
  const generated = provenance.generated ?? {};
  const generatedPaths = [generated.provenanceTable, generated.templateLicences,
    ...(generated.folderLicences ?? []).map((item) => item.path), ...(generated.folderNotices ?? []).map((item) => item.path)];
  for (const path of generatedPaths) {
    if (!nonEmptyString(path)) error("generated-path", "A generated file has no path.");
    else if (included.has(path)) error("generated-path-collision", `${path} is generated at release time but the exported tree already tracks it.`, { path });
  }
  for (const folder of generated.folderLicences ?? []) {
    useLicence(folder.licence, `Folder licence ${folder.path}`);
    if (!nonEmptyString(folder.appliesTo) || ![...included.keys()].some((path) => path.startsWith(folder.appliesTo))) {
      error("stale-folder-licence", `Folder licence ${folder.path} applies to ${String(folder.appliesTo)}, which holds no exported file.`);
    }
  }
  for (const notice of generated.folderNotices ?? []) {
    if (!nonEmptyString(notice.appliesTo) || ![...included.keys()].some((path) => path.startsWith(notice.appliesTo))) {
      error("stale-folder-notice", `Folder notice ${notice.path} applies to ${String(notice.appliesTo)}, which holds no exported file.`);
    }
  }

  // Licence texts: present in the candidate and byte-equal to the recorded upstream blob.
  const licenceRows = {};
  for (const id of [...usedLicences].sort()) {
    const licence = licences[id];
    const row = { name: licence.name, spdx: licence.spdx ?? null, osiApproved: licence.osiApproved === true, sourceAvailable: licence.sourceAvailable === true, text: licence.text ?? null, upstream: licence.upstream ?? null, upstreamGitBlob: licence.upstreamGitBlob ?? null, note: licence.note ?? null };
    if (licence.owner === true) {
      // The owner's own licence file is never read (owner's no-lock rule, PR #118); only its presence is reported.
      if (!included.has(licence.text)) {
        pending.push({ decision: "PR #118", code: "owner-licence-absent", message: `${licence.text} is not in the exported tree; the owner's licence files land with PR #118.` });
      }
      licenceRows[id] = row;
      continue;
    }
    if (!nonEmptyString(licence.text) || !included.has(licence.text)) {
      error("missing-licence-text", `Licence ${id} is used but its text ${String(licence.text)} is not in the exported tree.`, { path: licence.text ?? null });
      licenceRows[id] = row;
      continue;
    }
    const bytes = read(licence.text);
    row.textSha256 = sha256(bytes);
    row.textGitBlob = gitBlobId(bytes);
    if (licence.upstreamGitBlob !== undefined && licence.upstreamGitBlob !== null) {
      if (!HEX40.test(licence.upstreamGitBlob)) error("licence-blob-format", `Licence ${id} upstreamGitBlob is not a 40-hex blob id.`);
      else if (row.textGitBlob !== licence.upstreamGitBlob) {
        error("licence-text-drift", `${licence.text} is not the recorded upstream text for ${id} (blob ${row.textGitBlob}, expected ${licence.upstreamGitBlob}).`, { path: licence.text });
      }
    }
    licenceRows[id] = row;
  }

  // Render.
  const files = [];
  if (nonEmptyString(generated.provenanceTable)) {
    const table = sortedObject({
      schema: PROVENANCE_TABLE_SCHEMA,
      generatedFrom: identity,
      copyrightHolder: holder,
      copyrightHolderStatus: holder ? "recorded" : "pending-owner-decision",
      licences: licenceRows,
      templates: templateRows,
      templateFamilies: Object.fromEntries(Object.entries(families).map(([id, family]) => [id, { licence: family.licence, attributions: family.attributions ?? [], upstream: family.upstream ?? null, relation: family.relation, evidence: family.evidence }])),
      components: componentRows,
    });
    files.push({ path: generated.provenanceTable, bytes: Buffer.from(`${JSON.stringify(table, null, 2)}\n`, "utf8") });
  }
  if (nonEmptyString(generated.templateLicences)) {
    files.push({ path: generated.templateLicences, bytes: Buffer.from(renderTemplateLicences({ families, templateRows, licences, holderText, identity }), "utf8") });
  }
  for (const folder of generated.folderLicences ?? []) {
    const licence = licences[folder.licence];
    if (licence && nonEmptyString(licence.text) && included.has(licence.text) && licence.owner !== true) {
      files.push({ path: folder.path, bytes: Buffer.from(read(licence.text)) });
    }
    if (folder.decision) pending.push({ decision: folder.decision, code: "folder-licence-choice", message: `${folder.path} records ${folder.licence} for ${folder.appliesTo}; the owner confirms that choice.` });
  }
  for (const notice of generated.folderNotices ?? []) {
    files.push({ path: notice.path, bytes: Buffer.from(renderFolderNotice(notice), "utf8") });
  }
  return { files, errors, pending };
}

function renderTemplateLicences({ families, templateRows, licences, holderText, identity }) {
  const lines = [
    "# Workflow template licences",
    "",
    `Generated at release time from \`docs/public-release-provenance.json\` for source commit \`${identity.commit}\`. Do not edit; change the provenance source instead.`,
    "",
    "Workflow templates are hash-pinned, so they carry no in-file notice. This file is that notice: each template's licence, its upstream, and the statement that it was modified. Licence texts are in `third-party-licenses/`.",
    "",
    "- **MIT** templates descend from Comfy-Org/workflow_templates. The MIT permission notice is in `third-party-licenses/ComfyOrg-workflow-templates-MIT.txt`.",
    "- **LTX-2 Community License** templates descend from Lightricks ComfyUI-LTXVideo example workflows. That agreement is source-available, not an OSI-approved open-source licence: its use restrictions, revenue threshold and distribution terms travel with these files. Full text: `third-party-licenses/LTX-2-Community-License.txt`.",
    "- **AGPL-3.0-only** templates were built in this repository.",
    "",
  ];
  const byFamily = new Map();
  for (const row of templateRows) {
    if (!byFamily.has(row.family)) byFamily.set(row.family, []);
    byFamily.get(row.family).push(row);
  }
  for (const familyId of [...byFamily.keys()].sort()) {
    const family = families[familyId];
    const licence = licences[family.licence];
    lines.push(`## ${familyId}`, "");
    lines.push(`- Licence: ${licence?.name ?? family.licence}${(family.attributions ?? []).length ? `; notices also kept for ${family.attributions.map((id) => licences[id]?.name ?? id).join(", ")}` : ""}`);
    lines.push(`- Upstream: ${upstreamLine(family.upstream)}`);
    if (family.upstream?.revisionNote) lines.push(`- Upstream revision: ${family.upstream.revisionNote}`);
    lines.push(`- Relation: ${family.relation}`);
    if (family.upstream) {
      lines.push(`- Notice: modified by ${holderText} from ${family.upstream.path} in ${family.upstream.repository}; the changes are described above and in the package source named in the evidence.`);
    } else {
      lines.push(`- Notice: written by ${holderText}.`);
    }
    lines.push(`- Evidence: ${family.evidence.map((item) => `\`${item}\``).join(", ")}`, "");
    lines.push("| Template | SHA-256 |", "| --- | --- |");
    for (const row of byFamily.get(familyId).sort((left, right) => left.path.localeCompare(right.path, "en"))) {
      lines.push(`| \`${row.path}\` | \`${row.sha256}\` |`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}`;
}

function renderFolderNotice(notice) {
  const body = Array.isArray(notice.body) ? notice.body : [];
  return `${[`# ${notice.title ?? notice.appliesTo}`, "", ...body.flatMap((paragraph) => [paragraph, ""])].join("\n")}`;
}
