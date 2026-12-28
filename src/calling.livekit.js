import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "firebase/firestore";

import { db } from "./firebase.js";
import { Room, RoomEvent, Track } from "livekit-client";

const WORKER_URL =
  "https://lingering-sunset-624b.suryanarayana74788.workers.dev/token";

let activeCall = null;
let incomingUnsubscribe = null;
let membersCache = [];

export async function initCalling(user, area) {
  const memberSnap = await getDoc(doc(db, "familyMembers", user.uid));

  if (!memberSnap.exists() || memberSnap.data().status !== "approved") {
    return;
  }

  const familyId = memberSnap.data().familyId;

  const membersQuery = query(
    collection(db, "familyMembers"),
    where("familyId", "==", familyId),
    where("status", "==", "approved")
  );

  const membersSnap = await getDocs(membersQuery);

  membersCache = membersSnap.docs
    .map(item => ({ uid: item.id, ...item.data() }))
    .filter(item => item.uid !== user.uid);

  const oldPanel = document.getElementById("safeCallPanel");
  const oldHistory = document.getElementById("callHistoryPanel");
  oldPanel?.remove();
  oldHistory?.remove();

  area.insertAdjacentHTML("beforeend", `
    <section class="call-panel" id="safeCallPanel">
      <hr>
      <h2>Family Calling</h2>
      <p>Make a private audio or video call to an approved family member.</p>

      <div id="callMembers">
        ${membersCache.length ? membersCache.map(member => `
          <div class="call-member">
            <strong>${escapeCallHTML(member.displayName || "Family Member")}</strong>
            <p>${escapeCallHTML(member.email || "")}</p>
            <div class="call-buttons">
              <button class="call-audio"
                data-action="call" data-type="audio"
                data-uid="${escapeCallHTML(member.uid)}">Audio Call</button>

              <button class="call-video"
                data-action="call" data-type="video"
                data-uid="${escapeCallHTML(member.uid)}">Video Call</button>
            </div>
          </div>
        `).join("") : "<p>No other approved family members yet.</p>"}
      </div>

      <div id="incomingCalls"></div>
      <div id="activeCallArea"></div>
      <p id="callMessage" class="message"></p>
    </section>
  `);

  const panel = document.getElementById("safeCallPanel");

  panel.addEventListener("click", async event => {
    const button = event.target.closest("[data-action]");
    if (!button || button.disabled) return;

    const action = button.dataset.action;

    if (!["mute", "camera"].includes(action)) {
      button.disabled = true;
    }

    try {
      if (action === "call") {
        await startCall(
          user,
          familyId,
          button.dataset.uid,
          button.dataset.type
        );
      } else if (action === "accept") {
        await acceptCall(user, button.dataset.callId);
      } else if (action === "reject") {
        await rejectCall(button.dataset.callId);
      } else if (action === "end") {
        await endCall();
      } else if (action === "mute") {
        await toggleMute();
      } else if (action === "camera") {
        await toggleCamera();
      }
    } catch (error) {
      console.error("LiveKit calling error:", error);
      showMessage(error.message || "Calling failed.", true);
      button.disabled = false;
    }
  });

  const incomingQuery = query(
    collection(db, "callSessions"),
    where("familyId", "==", familyId),
    where("calleeUid", "==", user.uid),
    where("status", "==", "ringing")
  );

  incomingUnsubscribe?.();

  incomingUnsubscribe = onSnapshot(
    incomingQuery,
    snapshot => {
      const incomingArea = document.getElementById("incomingCalls");
      if (!incomingArea) return;

      incomingArea.innerHTML = snapshot.docs.map(item => {
        const call = item.data();
        const caller = membersCache.find(m => m.uid === call.callerUid);

        return `
          <div class="incoming-call">
            <h3>Incoming ${call.type === "video" ? "Video" : "Audio"} Call</h3>
            <p>From: ${escapeCallHTML(caller?.displayName || "Family Member")}</p>
            <button class="call-audio"
              data-action="accept" data-call-id="${item.id}">Accept</button>
            <button class="call-reject"
              data-action="reject" data-call-id="${item.id}">Reject</button>
          </div>
        `;
      }).join("");
    },
    error => {
      console.error("Incoming call listener:", error);
      showMessage("Unable to check incoming calls: " + error.message, true);
    }
  );

  initCallHistory(user, familyId, area);
}

async function getLiveKitToken(user, callId) {
  const idToken = await user.getIdToken();

  const response = await fetch(WORKER_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ callId })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Token request failed (${response.status})`);
  }

  if (!data.token || !data.serverUrl) {
    throw new Error("Invalid LiveKit token response.");
  }

  return data;
}

async function connectLiveKit(state, user) {
  showMessage("Connecting to secure call...");

  const credentials = await getLiveKitToken(user, state.callId);

  const room = new Room({
    adaptiveStream: true,
    dynacast: true
  });

  state.room = room;

  room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
    attachRemoteTrack(state, track, participant);
  });

  room.on(RoomEvent.TrackUnsubscribed, track => {
    track.detach().forEach(element => element.remove());
  });

  room.on(RoomEvent.Disconnected, () => {
    if (!state.cleaning && activeCall === state) {
      cleanupCall();
      showMessage("Call disconnected.", true);
    }
  });

  await room.connect(credentials.serverUrl, credentials.token);

  await room.localParticipant.setMicrophoneEnabled(true);

  if (state.type === "video") {
    await room.localParticipant.setCameraEnabled(true);
    attachLocalCamera(state);
  }

  renderActiveCall("Connected");
  showMessage("Connected.");
}

function attachRemoteTrack(state, track, participant) {
  const container = document.getElementById("remoteCallMedia");
  if (!container || activeCall !== state) return;

  const element = track.attach();

  if (track.kind === Track.Kind.Video) {
    element.autoplay = true;
    element.playsInline = true;
    element.className = "remote-livekit-video";
  } else {
    element.autoplay = true;
  }

  element.dataset.participant = participant.identity;
  container.appendChild(element);
}

function attachLocalCamera(state) {
  const container = document.getElementById("localCallMedia");
  if (!container || !state.room) return;

  const publication = state.room.localParticipant.getTrackPublication(
    Track.Source.Camera
  );

  const track = publication?.track;
  if (!track) return;

  container.innerHTML = "";

  const element = track.attach();
  element.autoplay = true;
  element.muted = true;
  element.playsInline = true;
  element.className = "local-livekit-video";

  container.appendChild(element);
}

async function startCall(user, familyId, calleeUid, type) {
  if (activeCall) throw new Error("A call is already active.");

  if (!["audio", "video"].includes(type)) {
    throw new Error("Invalid call type.");
  }

  const member = membersCache.find(m => m.uid === calleeUid);
  if (!member) throw new Error("Family member not found.");

  const callRef = doc(collection(db, "callSessions"));

  const state = {
    callId: callRef.id,
    familyId,
    role: "caller",
    localUid: user.uid,
    remoteUid: calleeUid,
    type,
    room: null,
    muted: false,
    cameraEnabled: type === "video",
    unsubCall: null,
    cleaning: false
  };

  activeCall = state;

  try {
    await setDoc(callRef, {
      callerUid: user.uid,
      calleeUid,
      familyId,
      type,
      status: "ringing",
      createdAt: serverTimestamp()
    });

    renderActiveCall(
      "Calling " + (member.displayName || "Family Member") + "..."
    );

    state.unsubCall = listenToCallStatus(state);

    await connectLiveKit(state, user);
    showMessage("Calling " + (member.displayName || "Family Member"));
  } catch (error) {
    await safelyEndFailedCall(state);
    throw error;
  }
}

async function acceptCall(user, callId) {
  if (activeCall) throw new Error("Another call is already active.");

  const callRef = doc(db, "callSessions", callId);
  const callSnap = await getDoc(callRef);

  if (!callSnap.exists()) {
    throw new Error("This call no longer exists.");
  }

  const call = callSnap.data();

  if (call.calleeUid !== user.uid || call.status !== "ringing") {
    throw new Error("This call is no longer available.");
  }

  const state = {
    callId,
    familyId: call.familyId,
    role: "callee",
    localUid: user.uid,
    remoteUid: call.callerUid,
    type: call.type,
    room: null,
    muted: false,
    cameraEnabled: call.type === "video",
    unsubCall: null,
    cleaning: false
  };

  activeCall = state;

  try {
    await updateDoc(callRef, {
      status: "accepted",
      acceptedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    renderActiveCall("Connecting...");
    state.unsubCall = listenToCallStatus(state);

    await connectLiveKit(state, user);
    showMessage("Call accepted.");
  } catch (error) {
    await safelyEndFailedCall(state);
    throw error;
  }
}

function listenToCallStatus(state) {
  return onSnapshot(
    doc(db, "callSessions", state.callId),
    snapshot => {
      if (!snapshot.exists() || activeCall !== state) return;

      const call = snapshot.data();

      if (["ended", "rejected"].includes(call.status)) {
        cleanupCall();
        showMessage(
          call.status === "rejected" ? "Call rejected." : "Call ended."
        );
      }
    },
    error => {
      console.error("Call status listener:", error);
    }
  );
}

async function safelyEndFailedCall(state) {
  try {
    await updateDoc(doc(db, "callSessions", state.callId), {
      status: "ended",
      updatedAt: serverTimestamp(),
      endedAt: serverTimestamp()
    });
  } catch (error) {
    console.error("Unable to update failed call:", error);
  }

  if (activeCall === state) cleanupCall();
}

async function rejectCall(callId) {
  await updateDoc(doc(db, "callSessions", callId), {
    status: "rejected",
    updatedAt: serverTimestamp()
  });

  showMessage("Call rejected.");
}

async function endCall() {
  if (!activeCall) return;

  const state = activeCall;

  try {
    await updateDoc(doc(db, "callSessions", state.callId), {
      status: "ended",
      updatedAt: serverTimestamp(),
      endedAt: serverTimestamp()
    });
  } finally {
    cleanupCall();
    showMessage("Call ended.");
  }
}

async function toggleMute() {
  if (!activeCall?.room) return;

  activeCall.muted = !activeCall.muted;

  await activeCall.room.localParticipant.setMicrophoneEnabled(
    !activeCall.muted
  );

  const button = document.querySelector('[data-action="mute"]');
  if (button) button.textContent = activeCall.muted ? "Unmute" : "Mute";
}

async function toggleCamera() {
  if (!activeCall?.room || activeCall.type !== "video") return;

  activeCall.cameraEnabled = !activeCall.cameraEnabled;

  await activeCall.room.localParticipant.setCameraEnabled(
    activeCall.cameraEnabled
  );

  const button = document.querySelector('[data-action="camera"]');
  if (button) {
    button.textContent = activeCall.cameraEnabled ? "Camera Off" : "Camera On";
  }

  if (activeCall.cameraEnabled) {
    attachLocalCamera(activeCall);
  } else {
    const container = document.getElementById("localCallMedia");
    if (container) container.innerHTML = "";
  }
}

function renderActiveCall(status) {
  const area = document.getElementById("activeCallArea");
  if (!area || !activeCall) return;

  area.innerHTML = `
    <div class="active-call">
      <h3>${activeCall.type === "video" ? "Video Call" : "Audio Call"}</h3>
      <p>${escapeCallHTML(status)}</p>

      <div id="remoteCallMedia" class="remote-call-media"></div>
      <div id="localCallMedia" class="local-call-media"></div>

      <div class="call-buttons">
        <button data-action="mute" class="call-audio">Mute</button>

        ${activeCall.type === "video"
          ? '<button data-action="camera" class="call-video">Camera Off</button>'
          : ""}

        <button data-action="end" class="call-reject">End Call</button>
      </div>
    </div>
  `;

  if (activeCall.room) attachLocalCamera(activeCall);
}

function cleanupCall() {
  if (!activeCall) return;

  const state = activeCall;
  activeCall = null;
  state.cleaning = true;

  state.unsubCall?.();

  if (state.room) {
    state.room.removeAllListeners();
    state.room.disconnect();
  }

  const area = document.getElementById("activeCallArea");
  if (area) area.innerHTML = "";
}

function initCallHistory(user, familyId, area) {
  area.insertAdjacentHTML("beforeend", `
    <section class="call-panel" id="callHistoryPanel">
      <hr>
      <h2>Call History</h2>
      <div id="callHistoryList">Loading call history...</div>
    </section>
  `);

  const history = new Map();

  function refreshHistory() {
    const container = document.getElementById("callHistoryList");
    if (!container) return;

    const calls = [...history.values()].sort(
      (a, b) =>
        (b.createdAt?.toMillis?.() || 0) -
        (a.createdAt?.toMillis?.() || 0)
    );

    if (!calls.length) {
      container.innerHTML = "<p>No calls yet.</p>";
      return;
    }

    container.innerHTML = calls.map(call => {
      const outgoing = call.callerUid === user.uid;
      const otherUid = outgoing ? call.calleeUid : call.callerUid;
      const person = membersCache.find(m => m.uid === otherUid);
      const name = person?.displayName || person?.email || "Family Member";

      let status = call.status;

      if (status === "rejected") status = "Rejected";
      else if (status === "ended") {
        status = call.acceptedAt ? "Completed" : "Missed";
      } else if (status === "ringing") status = "Ringing";
      else if (status === "accepted") status = "In progress";

      const start = call.createdAt?.toDate?.();
      const dateText = start ? start.toLocaleString() : "Time unavailable";

      let duration = "—";

      if (call.acceptedAt) {
        const startTime = call.acceptedAt.toMillis();
        const endTime = call.endedAt?.toMillis?.();

        if (endTime) {
          const seconds = Math.max(
            0,
            Math.floor((endTime - startTime) / 1000)
          );
          duration = `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
        } else if (call.status === "accepted") {
          duration = "In progress";
        }
      }

      return `
        <div class="call-member">
          <strong>${escapeCallHTML(name)}</strong>
          <p>${outgoing ? "Outgoing" : "Incoming"} · ${call.type === "video" ? "Video" : "Audio"}</p>
          <p>Status: ${escapeCallHTML(status)}</p>
          <p>${escapeCallHTML(dateText)}</p>
          <p>Duration: ${escapeCallHTML(duration)}</p>
        </div>
      `;
    }).join("");
  }

  function listenToCalls(field) {
    const callsQuery = query(
      collection(db, "callSessions"),
      where("familyId", "==", familyId),
      where(field, "==", user.uid)
    );

    return onSnapshot(
      callsQuery,
      snapshot => {
        snapshot.docChanges().forEach(change => {
          history.set(change.doc.id, change.doc.data());
        });
        refreshHistory();
      },
      error => {
        console.error("Call history error:", error);
        const container = document.getElementById("callHistoryList");
        if (container) {
          container.textContent =
            "Unable to load call history: " + error.message;
        }
      }
    );
  }

  listenToCalls("callerUid");
  listenToCalls("calleeUid");
}

function showMessage(message, error = false) {
  const element = document.getElementById("callMessage");
  if (!element) return;

  element.textContent = message;
  element.className = error ? "message error" : "message";
}

function escapeCallHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}
