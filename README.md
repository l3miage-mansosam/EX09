Titre
Mini app Web temps réel (WS + SQLite)

Prérequis
- Node.js 18+
- npm

Installation
- npm install
- npm start
- Ouvrir http://localhost:3000 dans deux onglets

Architecture
- Express sert le frontend et API REST (auth, métriques, logs)
- WebSocket (ws) pour sync en temps réel (add/update/delete)
- SQLite (better-sqlite3) pour persistance (users, items, audit_logs)

Sécurité (exemples implémentés)
- Rate limiting par utilisateur (fenêtre glissante)
- Validation + sanitisation du contenu (taille, strip HTML)
- Autorisation serveur: seul le propriétaire peut modifier/supprimer

Monitoring
- /metrics: connexions totales/actives, messages traités
- Ping/pong pour RTT (affiché côté client)
- /logs: derniers événements de synchronisation (affiché côté client)

Gestion des erreurs
- Vérifs d’entrée (HTTP + WS)
- Codes HTTP clairs et messages concis
- Clôture de socket si non authentifié ou abus

Limites et améliorations
- Rate limit en mémoire (pas distribué)
- Pas de CRDT; simple last-write-wins côté serveur
- Pas de bus pub/sub inter-nœuds (mononœud local)
- Amélioration possible: CRDT LWW-set, persistance des sessions, tests auto

Scripts utiles
- npm start: lance le serveur sur 3000
