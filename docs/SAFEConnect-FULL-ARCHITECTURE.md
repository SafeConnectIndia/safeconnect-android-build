# SafeConnect Full Product Architecture

Status: architecture baseline for the full Android Phone + private family platform.
Target package: `com.safeconnect.family`
Current backend: Firebase Auth + Firestore + Realtime Database (if enabled) + LiveKit/WebRTC.
Primary principle: preserve existing family identity, membership, invites, presence and calling flows while replacing local-only phone data with Android-native data sources.

## 1. Product modules

### A. Phone (SIM / carrier network)
- Dialer: keypad, editable number, T9 contact search, paste, long-press delete, speed dial and call confirmation.
- Contacts: Android Contacts Provider as the system source of truth; create, view, edit, delete, favorites, contact photos, multiple numbers and search. Optional in-app-only contacts must be clearly marked.
- Recents: native call log (incoming, outgoing, missed, rejected, blocked, duration, timestamp, SIM/account); filter, search, callback and clear where Android grants access.
- In-call: incoming/active/held states, answer, reject, end, mute, speaker, keypad/DTMF, hold, swap/merge where Telecom supports it, and call waiting.
- SIM: list active subscriptions and PhoneAccounts, show SIM labels/slots, let user choose a SIM before placing a call; remember per-contact preference only with user consent.
- Phone settings: default dialer status/request, blocked numbers, caller ID/call waiting/call forwarding entry points where carrier/device exposes them, emergency calling handoff, voicemail entry point where configured.
- Safety: local block list, optional spam-warning integration, no fabricated spam reputation.

### B. Family (internet / data network)
- Private one-to-one and family group chat, delivery/read state, typing/presence, replies/reactions, media and document sharing, voice messages.
- One-to-one and group audio/video using the existing WebRTC/LiveKit foundation.
- Family directory and membership approval; family-only access enforced by backend rules, not UI hiding.
- Location sharing: explicit per-member consent, duration controls, visible ongoing indicator, pause/stop and revoke; background location only after Android permission and foreground-service requirements are met.
- Safety Center: SOS workflow, trusted family recipients, check-in, optional safe zones/geofence alerts, battery/network/last-updated indicators.
- Push notifications and deep links to the correct family/call/chat screen.

## 2. Android architecture

Use a layered architecture; UI never calls Android framework APIs directly.

- `ui/`: Phone, Contacts, Recents, SIM picker, InCall, Chats, Family, Location, Safety Center.
- `domain/`: use cases and models (PlaceCall, ObserveCalls, SearchContacts, ObserveCallLog, SelectPhoneAccount, SendFamilyMessage, StartLocationShare, TriggerSOS).
- `data/`: repositories, Firebase adapters, local cache, serialization and migrations.
- `native/telecom/`: RoleManager, TelecomManager, InCallService, Call.Callback, PhoneAccountHandle and subscription mapping.
- `native/contacts/`: ContactsContract provider and runtime permission handling.
- `native/location/`: Fused Location Provider / Android location APIs, foreground service, notification and geofence lifecycle.
- `native/notifications/`: notification channels, FCM routing and full-screen call notification policy.
- Capacitor bridge: narrow typed plugins with explicit permission/status results; do not expose arbitrary Android APIs to JavaScript.

### Native calling requirements
- A true default Phone app must qualify for and request `RoleManager.ROLE_DIALER`; implement the required dial intent and a compliant `InCallService`.
- Use `TelecomManager.placeCall` with a selected `PhoneAccountHandle` for SIM/account selection. `ACTION_CALL` by itself does not guarantee dual-SIM selection.
- Maintain a collection of active `Call` instances, not a single static current call. Subscribe/unsubscribe callbacks for each call and derive UI state from Telecom.
- Use `Call.answer`, `reject`, `disconnect`, `hold`, `unhold`, `playDtmfTone`, `stopDtmfTone`, `postDialContinue` only when supported by the call state/capabilities.
- Call log and contact access must be permission-gated and tested against the default-dialer role and Play policy. Request only the permissions needed for an enabled feature.
- Android versions/OEMs may restrict background launch and full-screen intents; notification permission and full-screen intent eligibility must be checked at runtime.

## 3. Firebase data boundaries

Existing collections remain compatible: `families`, `familyMembers`, `invites`, `joinRequests`, and existing call/presence records.

Add versioned collections/documents only after rules and indexes are reviewed:
- `familyChats/{chatId}`: familyId, type, memberUids, createdAt, updatedAt.
- `familyChats/{chatId}/messages/{messageId}`: senderUid, type, text or storage reference, createdAt, editedAt, replyTo, delivery/read metadata.
- `familyLocationShares/{shareId}`: familyId, ownerUid, audienceUids, startedAt, expiresAt, active, precision; location samples should use a retention-limited subcollection or RTDB path.
- `familySafetyEvents/{eventId}`: familyId, ownerUid, type (SOS/check-in/geofence), createdAt, status, recipientUids, acknowledgedAt.
- `userDevices/{uid}/tokens/{tokenId}`: FCM token metadata and updatedAt.
- Presence should be ephemeral and should not be treated as proof of identity or authorization.

Security rules must verify authenticated UID, approved family membership, matching familyId, sender identity, and audience membership. Location and message reads must be scoped to explicitly authorized family members. Never rely on client-side filtering. Do not deploy permissive rules. Existing Firestore rules currently deny all access; enabling new features requires a deliberate reviewed ruleset and emulator tests before production deployment.

Media must be stored in Firebase Storage (or a configured media service) with access rules; do not store raw media blobs in Firestore. Add retention/deletion behavior for messages, location samples and safety events.

## 4. Platform capability boundaries

| Feature | Feasibility |
|---|---|
| Dialer, native SIM call placement | Implementable; default dialer role and device testing required |
| Contacts and call history | Implementable with Android permissions/role; OEM and Play policy constraints apply |
| Dual-SIM picker | Implementable on supported multi-SIM devices; carrier/account availability varies |
| Answer/reject/end/mute/speaker/hold | Telecom/device capability dependent |
| Call waiting/forwarding/caller ID | Often carrier-controlled; expose system/carrier settings where direct APIs are unavailable |
| Voicemail | Carrier and PhoneAccount dependent |
| Spam detection | Requires a trustworthy data provider; no universal public spam database assumed |
| Call recording | Not promised; OEM/carrier/legal restrictions vary substantially |
| Family chat and internet calls | Implementable with Firebase + LiveKit/WebRTC |
| Background live location | Requires explicit consent, Android background/foreground-service permissions and visible controls |
| Emergency/SOS | App can notify trusted contacts; it cannot replace emergency services or guarantee delivery |

SMS/MMS is a separate Android role and permission surface and is not included in this Phone + Family baseline unless explicitly added later.

## 5. Delivery phases and acceptance criteria

### Phase 0 — Baseline and safety
- Preserve existing Firebase auth, family membership, invites, WebRTC and LiveKit behavior.
- Add architecture documentation, build checks and Android emulator test plan.
- Verify Firestore/Storage rules and do not silently widen access.

### Phase 1 — Native Phone foundation
- Correct default-dialer eligibility/role request and dial intent handling.
- Telecom-based outgoing calls, multi-call state model and native in-call controls.
- Explicit capability/status API from Android to the Phone UI.
- Acceptance: install on supported Android versions; set/unset default role; receive and place SIM calls; answer/reject/end; no regression in family internet calls.

### Phase 2 — Contacts, Recents and SIM
- Contacts Provider CRUD/search/favorites and call-log repository.
- Subscription/PhoneAccount discovery and SIM picker before call.
- Permission education, denial/retry paths, empty/error/loading states.
- Acceptance: data matches Android system Contacts/Phone app; dual-SIM selection verified on a real dual-SIM device; permission denial never crashes.

### Phase 3 — Family communication
- Message repository, chat list, one-to-one/group messages, attachments and delivery/read state.
- Push routing and secure family membership checks.
- Acceptance: cross-account family tests, unauthorized-user tests, offline/retry tests and media access tests.

### Phase 4 — Location and Safety Center
- Consent-based sharing, visible foreground notification, expiration/revocation, SOS and safe-zone events.
- Acceptance: permission revoked, app killed, device offline, battery saver and expired share scenarios all handled safely.

### Phase 5 — Hardening and release
- Unit tests, Firestore rules emulator tests, Android instrumentation tests, accessibility, privacy review, battery/network testing and signed release pipeline.
- Real-device matrix: Android versions, OEMs, single/dual SIM, lock screen, notification permissions, Bluetooth/headset and call waiting.

## 6. Engineering rules
- Never claim a native capability works until verified on a physical device.
- Never store Android call logs or private contacts in Firestore by default.
- Never upload location continuously without a visible, revocable user-controlled share.
- Never log access tokens, API secrets, message contents or precise location.
- Preserve existing Firebase project IDs, app package and family data.
- Use migrations and backwards-compatible adapters; do not rewrite the backend wholesale.
