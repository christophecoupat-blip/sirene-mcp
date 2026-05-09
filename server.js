/**
 * Serveur MCP – API SIRENE (INSEE)
 * ADALTA – Perpignan
 *
 * Transport : SSE (Server-Sent Events) pour Claude.ai Connectors
 * Déployé sur : Render
 *
 * Outils exposés :
 *   1. recherche_par_siren      → fiche complète d'une personne morale
 *   2. recherche_par_siret      → fiche d'un établissement précis
 *   3. recherche_par_denomination → recherche textuelle sur la raison sociale
 */

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

// ─────────────────────────────────────────────
// 1. CONFIGURATION
// ─────────────────────────────────────────────

const PORT = process.env.PORT || 3000;

// Variables d'environnement à définir dans Render :
//   INSEE_CONSUMER_KEY     → "Client ID" affiché sur portail-api.insee.fr
//   INSEE_CONSUMER_SECRET  → "Client secret" affiché sur portail-api.insee.fr
const CONSUMER_KEY    = process.env.INSEE_CONSUMER_KEY;
const CONSUMER_SECRET = process.env.INSEE_CONSUMER_SECRET;

const INSEE_TOKEN_URL = "https://portail-api.insee.fr/token";
const SIRENE_BASE     = "https://api.insee.fr/entreprises/sirene/V3.11";

// ─────────────────────────────────────────────
// 2. GESTION DU TOKEN OAUTH2 (cache en mémoire)
// ─────────────────────────────────────────────

let tokenCache = { value: null, expiresAt: 0 };

async function getToken() {
  const now = Date.now();
  if (tokenCache.value && now < tokenCache.expiresAt - 30_000) {
    return tokenCache.value; // token encore valide (marge 30 s)
  }

  const credentials = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString("base64");

  const resp = await fetch(INSEE_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`INSEE auth error ${resp.status}: ${txt}`);
  }

  const data = await resp.json();
  tokenCache = {
    value:     data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };
  return tokenCache.value;
}

// ─────────────────────────────────────────────
// 3. FONCTIONS D'APPEL API SIRENE
// ─────────────────────────────────────────────

async function sireneFetch(path) {
  const token = await getToken();
  const resp = await fetch(`${SIRENE_BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept:        "application/json",
    },
  });

  if (resp.status === 404) return null;

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`SIRENE API ${resp.status}: ${txt}`);
  }

  return resp.json();
}

// ── 3a. Formatage d'une unité légale (SIREN) ──────────────────────────────

function formatUniteLegale(u) {
  const p = u.periodesUniteLegale?.[0] ?? {};
  const lines = [
    `**SIREN :** ${u.siren}`,
    `**Dénomination :** ${p.denominationUniteLegale ?? p.nomUniteLegale ?? "—"}`,
    `**Forme juridique :** ${p.categorieJuridiqueUniteLegale ?? "—"}`,
    `**Activité principale (APE) :** ${p.activitePrincipaleUniteLegale ?? "—"}`,
    `**État :** ${p.etatAdministratifUniteLegale === "A" ? "✅ Actif" : "❌ Cessé"}`,
    `**Date création :** ${u.dateCreationUniteLegale ?? "—"}`,
    `**Économie sociale et solidaire :** ${p.economieSocialeSolidaireUniteLegale ?? "—"}`,
    `**Nombre d'établissements :** ${u.nombrePeriodesUniteLegale ?? "—"}`,
  ];

  // Dirigeant personne physique
  if (p.nomUniteLegale) {
    lines.push(
      `**Nom :** ${p.nomUniteLegale}`,
      `**Prénom :** ${p.prenomUsuelUniteLegale ?? "—"}`
    );
  }

  return lines.join("\n");
}

// ── 3b. Formatage d'un établissement (SIRET) ──────────────────────────────

function formatEtablissement(e) {
  const p = e.periodesEtablissement?.[0] ?? {};
  const adr = e.adresseEtablissement ?? {};
  const lines = [
    `**SIRET :** ${e.siret}`,
    `**SIREN :** ${e.siren}`,
    `**NIC :** ${e.nic}`,
    `**Établissement siège :** ${e.etablissementSiege ? "Oui" : "Non"}`,
    `**État :** ${p.etatAdministratifEtablissement === "A" ? "✅ Actif" : "❌ Fermé"}`,
    `**Enseigne :** ${p.enseigne1Etablissement ?? "—"}`,
    `**Activité (APE) :** ${p.activitePrincipaleEtablissement ?? "—"}`,
    `**Date création :** ${e.dateCreationEtablissement ?? "—"}`,
    `**Adresse :** ${[
      adr.numeroVoieEtablissement,
      adr.typeVoieEtablissement,
      adr.libelleVoieEtablissement,
      adr.codePostalEtablissement,
      adr.libelleCommuneEtablissement,
    ]
      .filter(Boolean)
      .join(" ")}`,
    `**Tranche effectif :** ${e.trancheEffectifsEtablissement ?? "—"}`,
  ];
  return lines.join("\n");
}

// ─────────────────────────────────────────────
// 4. CRÉATION DU SERVEUR MCP
// ─────────────────────────────────────────────

function buildMcpServer() {
  const server = new McpServer({
    name:    "sirene-mcp",
    version: "1.0.0",
  });

  // ── Outil 1 : recherche_par_siren ──────────────────────────────────────

  server.tool(
    "recherche_par_siren",
    "Interroge l'API SIRENE (INSEE) pour obtenir la fiche complète d'une personne morale ou physique à partir de son numéro SIREN (9 chiffres). Retourne la dénomination, la forme juridique, le code APE, la date de création, l'état administratif.",
    { siren: z.string().regex(/^\d{9}$/, "Le SIREN doit comporter exactement 9 chiffres") },
    async ({ siren }) => {
      const data = await sireneFetch(`/siren/${siren}`);
      if (!data) {
        return { content: [{ type: "text", text: `Aucune entreprise trouvée pour le SIREN ${siren}.` }] };
      }
      const text = formatUniteLegale(data.uniteLegale);
      return { content: [{ type: "text", text }] };
    }
  );

  // ── Outil 2 : recherche_par_siret ─────────────────────────────────────

  server.tool(
    "recherche_par_siret",
    "Interroge l'API SIRENE (INSEE) pour obtenir la fiche d'un établissement précis à partir de son numéro SIRET (14 chiffres). Retourne l'adresse complète, l'enseigne, le code APE établissement, l'état administratif.",
    { siret: z.string().regex(/^\d{14}$/, "Le SIRET doit comporter exactement 14 chiffres") },
    async ({ siret }) => {
      const data = await sireneFetch(`/siret/${siret}`);
      if (!data) {
        return { content: [{ type: "text", text: `Aucun établissement trouvé pour le SIRET ${siret}.` }] };
      }
      const text = formatEtablissement(data.etablissement);
      return { content: [{ type: "text", text }] };
    }
  );

  // ── Outil 3 : recherche_par_denomination ──────────────────────────────

  server.tool(
    "recherche_par_denomination",
    "Recherche dans le répertoire SIRENE les entreprises dont la raison sociale correspond au terme fourni. Retourne jusqu'à 5 résultats avec SIREN, dénomination, forme juridique et état. Utile pour retrouver le SIREN d'un client à partir de son nom.",
    {
      denomination: z.string().min(2, "Saisir au moins 2 caractères"),
      nombre:       z.number().int().min(1).max(20).default(5),
    },
    async ({ denomination, nombre }) => {
      const q    = encodeURIComponent(`denominationUniteLegale:"${denomination}"`);
      const data = await sireneFetch(`/siren?q=${q}&nombre=${nombre}`);

      if (!data || !data.unitesLegales?.length) {
        return {
          content: [{ type: "text", text: `Aucun résultat pour "${denomination}".` }],
        };
      }

      const lines = data.unitesLegales.map((u, i) => {
        const p = u.periodesUniteLegale?.[0] ?? {};
        const etat = p.etatAdministratifUniteLegale === "A" ? "✅" : "❌";
        return `${i + 1}. ${etat} **${p.denominationUniteLegale ?? "—"}** — SIREN ${u.siren} — ${p.categorieJuridiqueUniteLegale ?? "—"} — APE ${p.activitePrincipaleUniteLegale ?? "—"}`;
      });

      const total = data.header?.total ?? "?";
      const header = `**${total} résultat(s) pour "${denomination}" — ${Math.min(nombre, data.unitesLegales.length)} affichés :**\n`;

      return { content: [{ type: "text", text: header + lines.join("\n") }] };
    }
  );

  return server;
}

// ─────────────────────────────────────────────
// 5. SERVEUR EXPRESS AVEC TRANSPORT SSE
// ─────────────────────────────────────────────

const app = express();
app.use(express.json());

// Stockage des transports actifs par session
const transports = new Map();

// ── GET /sse  : ouverture du canal SSE ────────────────────────────────────
app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const sessionId = transport.sessionId;
  transports.set(sessionId, transport);

  res.on("close", () => {
    transports.delete(sessionId);
    console.log(`Session ${sessionId} fermée.`);
  });

  const mcpServer = buildMcpServer();
  await mcpServer.connect(transport);
  console.log(`Session ${sessionId} ouverte.`);
});

// ── POST /messages : réception des requêtes MCP ───────────────────────────
app.post("/messages", async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports.get(sessionId);

  if (!transport) {
    return res.status(404).json({ error: `Session ${sessionId} introuvable.` });
  }

  await transport.handlePostMessage(req, res, req.body);
});

// ── GET /health : sonde Render ────────────────────────────────────────────
app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "sirene-mcp", timestamp: new Date().toISOString() });
});

// ─────────────────────────────────────────────
// 6. DÉMARRAGE
// ─────────────────────────────────────────────

if (!CONSUMER_KEY || !CONSUMER_SECRET) {
  console.error("⚠️  Variables manquantes : INSEE_CONSUMER_KEY et INSEE_CONSUMER_SECRET doivent être définies.");
  process.exit(1);
}

app.listen(PORT, () => {
  console.log(`✅ Serveur MCP SIRENE démarré sur le port ${PORT}`);
  console.log(`   SSE   → http://localhost:${PORT}/sse`);
  console.log(`   Santé → http://localhost:${PORT}/health`);
});
