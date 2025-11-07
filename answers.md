Partie A – Théorie

Question 1 – Services cloud temps réel
a)
- Firebase (Cloud Firestore avec snapshots temps réel)
- Ably (pub/sub managé)

b)
- Modèle de données:
  - Firestore: documents/collections (NoSQL hiérarchique, schéma flexible).
  - Ably: canaux de messages (pub/sub), payload libre (JSON, texte, binaire).
- Persistance:
  - Firestore: base de données persistante, requêtes, index, TTL, règles de sécurité.
  - Ably: messages éphémères; historique optionnel (persisted history) limité, pas une base de données primaire.
- Mode d’écoute:
  - Firestore: listeners par requêtes/collections (snapshot + diffs).
  - Ably: abonnement à des channels/topics, events arbitraires.
- Scalabilité:
  - Firestore: auto-scale lecture/écriture, limites par doc/collection (hotspots), nécessite modèle d’accès prudent.
  - Ably: très scalable en fan-out temps réel, backpressure et QoS, limite surtout en quota messages/connections.

Explication: Firestore est un store de données avec notifications; Ably est un réseau temps réel de messages. Les patterns d’accès (requêtes vs topics) dictent les limites.

c)
- Firestore: app CRUD collaborative avec requêtes filtrées (ex: kanban partagé).
- Ably: chat/multiplayer à latence faible, broadcast d’événements (ex: tracking en direct).

Question 2 – Sécurité temps réel
a) Risques et mitigations
- DDoS par connexions persistantes: limite de connexions/IP, timeouts inactifs, quotas par clé/token, WAF.
- Abus de fan-out (spam messages): rate limiting par utilisateur/canal, taille max de payload, backpressure côté serveur.
- Fuite de données via abonnements non autorisés: auth forte (JWT), contrôle d’accès par canal/ressource, vérification serveur avant abonnement.

b) Importance de la gestion des identités
- Le temps réel ouvre un flux continu: il faut savoir “qui” écoute et “à quoi” il a droit. L’identité (et les claims) conditionne l’abonnement, la portée des messages, l’audit, et la révocation (tokens expirables/rotatifs). Sans ça, la moindre erreur d’abonnement devient une fuite en direct.

Question 3 – WebSockets vs Webhooks
a)
- WebSocket: canal bidirectionnel full-duplex entre client et serveur, connexion persistante.
- Webhook: callback HTTP envoyé par un serveur A vers un serveur B quand un événement survient (push unidirectionnel).

b)
- WebSocket avantages: faible latence; bidirectionnel en continu. Limites: gestion d’état/ressources (connexions longues); complexité réseau (LB sticky, scaling).
- Webhook avantages: simple, découplé serveur-serveur; passe bien les firewalls (HTTP). Limites: pas temps réel strict (retries, files); pas de canal client continu.

c)
- Webhook préférable pour intégrer des événements inter-services (B2B), peu fréquents, tolérants au délai, et quand le récepteur expose juste une URL publique.

Question 4 – CRDT & Collaboration
a)
- Un CRDT est une structure de données répliquée qui converge sans coordination forte: chaque réplique applique des opérations commutatives/idempotentes, la convergence est garantie.

b)
- Exemple: édition collaborative de liste de tâches offline-first (ajouts/suppressions/renommage) entre mobiles et web, sync opportuniste.

c)
- Les CRDT définissent des opérations qui se combinent de façon associative/commutative/idempotente (ex: LWW, G-Counter). Pas besoin d’ordonnancement global: peu importe l’ordre d’arrivée, l’état final converge.

Question 5 – Monitoring temps réel
a)
- Connexions actives; taux de messages (in/out); latence RTT/p99. Optionnel: tailles de files/backpressure, erreurs.

b)
- Prometheus scrape métriques; Grafana visualise alertes/dashboards (pics de connexions, montée de latence, saturation CPU). On corrèle trafic et erreurs.

c)
- Logs: événements discrets (texte). Traces: parcours d’une requête distribuée avec spans. Métriques: séries temporelles numériques agrégables.

Question 6 – Déploiement & Connexions persistantes
a)
- Load balancing: WebSockets nécessitent du sticky (affinité) ou du partage d’état (pub/sub). Les LB L7 doivent supporter l’upgrade. Drainage de connexions lors des déploiements.
- Scalabilité: horizontalisation + bus pub/sub (Redis, NATS) pour le fan-out inter-nœuds; limites par nœud en file descriptors/mémoire.

b)
- Kubernetes: rolling updates, probes (readiness) pour drainer proprement; HPA sur métriques (connexions, CPU); Services/Ingress gèrent l’upgrade WS; config déclarative.

Question 7 – Stratégies de résilience client
a)
- Auto-reconnexion avec exponential backoff + jitter.
- File locale des messages à envoyer, avec retry et déduplication (ids).
- Heartbeat/ping-pong pour détecter la coupure et basculer en “offline” (et UI adaptée).

b)
- Exponential backoff: on double le délai entre tentatives (p.ex. 0.5s, 1s, 2s, 4s…), borné par un max, avec un léger aléa (jitter) pour éviter l’effet troupeau.

Partie B – Pratique (notes)
- WebSocket local (ws), SQLite, auth JWT, 3 règles de sécu: rate limit, validation/sanitisation, contrôle d’auteur (owner-only).
- Monitoring: compteurs, latence estimée, logs de sync visibles côté UI.
