# sirene-mcp — Serveur MCP pour l'API SIRENE (INSEE)

Serveur MCP exposant le répertoire SIRENE à Claude via le protocole SSE.  
Développé pour **ADALTA** — Perpignan.

---

## Outils exposés à Claude

| Outil | Description |
|-------|-------------|
| `recherche_par_siren` | Fiche complète d'une entreprise à partir du SIREN (9 chiffres) |
| `recherche_par_siret` | Fiche d'un établissement à partir du SIRET (14 chiffres) |
| `recherche_par_denomination` | Recherche textuelle sur la raison sociale → retourne jusqu'à 20 résultats |

---

## Prérequis : obtenir vos clés API INSEE

1. Créer un compte sur **https://portail-api.insee.fr**
2. Dans le tableau de bord, cliquer **Applications → Créer une application**
3. Souscrire à l'API **« Sirene V3 »** (gratuite, activation immédiate)
4. Copier le **Consumer Key** et le **Consumer Secret** (onglet *Clés de production*)

---

## Déploiement sur Render

### Étape 1 — Pousser le code sur GitHub

```bash
git init
git add .
git commit -m "init: sirene-mcp"
gh repo create sirene-mcp --public --push
# ou : git remote add origin https://github.com/VOTRE_COMPTE/sirene-mcp.git && git push
```

### Étape 2 — Créer le service sur Render

1. Aller sur **https://render.com** → *New → Web Service*
2. Connecter votre repo GitHub `sirene-mcp`
3. Paramètres du service :

| Champ | Valeur |
|-------|--------|
| **Name** | `sirene-mcp` |
| **Runtime** | `Node` |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Instance Type** | `Free` (suffisant) |

### Étape 3 — Ajouter les variables d'environnement

Dans Render → *Environment → Add Environment Variable* :

| Clé | Valeur |
|-----|--------|
| `INSEE_CONSUMER_KEY` | votre Consumer Key INSEE |
| `INSEE_CONSUMER_SECRET` | votre Consumer Secret INSEE |

Cliquer **Save Changes** → Render relance automatiquement le service.

### Étape 4 — Vérifier le déploiement

```bash
curl https://sirene-mcp.onrender.com/health
# → {"status":"ok","service":"sirene-mcp","timestamp":"..."}
```

---

## Connexion à Claude.ai

1. Aller sur **claude.ai → Settings → Connectors → Add MCP Server**
2. Renseigner :
   - **Name :** `SIRENE INSEE`
   - **URL :** `https://sirene-mcp.onrender.com/sse`
3. Cliquer **Connect**

Claude dispose alors des 3 outils SIRENE dans toutes ses conversations.

---

## Test rapide dans Claude

```
Recherche le SIREN 482696283 dans le répertoire SIRENE.
```

```
Trouve les entreprises dont la raison sociale contient "CB Business".
```

---

## Développement local

```bash
npm install

# Créer un fichier .env
echo "INSEE_CONSUMER_KEY=xxx" >> .env
echo "INSEE_CONSUMER_SECRET=yyy" >> .env

# Lancer
node --env-file=.env server.js
```

---

## Notes techniques

- **Token OAuth2** : l'authentification INSEE utilise le flux *client_credentials*. Le token (valide 7 jours) est mis en cache en mémoire et renouvelé automatiquement 30 secondes avant expiration.
- **API utilisée** : Sirene V3.11 — endpoint officiel `https://api.insee.fr/entreprises/sirene/V3.11`
- **Transport** : SSE (*Server-Sent Events*) sur `GET /sse` + `POST /messages`, conforme au protocole MCP de Claude.
