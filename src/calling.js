import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  addDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "firebase/firestore";

import { db } from "./firebase.js";

let activeCall = null;
let incomingUnsubscribe = null;
let membersCache = [];

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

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
    .filter(item => item.status === "approved" && item.uid !== user.uid);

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
                data-action="call"
                data-type="audio"
                data-uid="${member.uid}">Audio Call</button>
              <button class="call-video"
                data-action="call"
                data-type="video"
                data-uid="${member.uid}">Video Call</button>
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

    if (action !== "mute" && action !== "camera") {
      button.disabled = true;
    }

    try {
      if (action === "call") {
        await startCall(user, familyId, button.dataset.uid, button.dataset.type);
      }

      if (action === "accept") {
        await acceptCall(user, button.dataset.callId);
      }

      if (action === "reject") {
        await rejectCall(button.dataset.callId);
      }

      if (action === "end") {
        await endCall();
      }

      if (action === "mute") {
        toggleMute();
      }

      if (action === "camera") {
        toggleCamera();
      }
    } catch (error) {
      console.error("Calling error:", error);
      showMessage(error.message || "Calling operation failed.", true);
      button.disabled = false;
    }
  });

  const incomingQuery = query(
    collection(db, "callSessions"),
    where("familyId", "==", familyId),
    where("calleeUid", "==", user.uid),
    where("status", "==", "ringing")
  );

  incomingUnsubscribe = onSnapshot(incomingQuery, snapshot => {
    console.log("INCOMING CALL LISTENER:", snapshot.size);
    snapshot.docs.forEach(item => {
      console.log("INCOMING CALL DATA:", item.id, item.data());
    });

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
            data-action="accept"
            data-call-id="${item.id}">Accept</button>
          <button class="call-reject"
            data-action="reject"
            data-call-id="${item.id}">Reject</button>
        </div>
      `;
    }).join("");
  }, error => {
    console.error("Incoming call listener:", error);
    showMessage("Unable to check incoming calls: " + error.message, true);
  });

  initCallHistory(user, familyId, area);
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

    const calls = [...history.values()].sort((a, b) =>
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

      if (status === "rejected") {
        status = "Rejected";
      } else if (status === "ended") {
        status = call.acceptedAt ? "Completed" : "Missed";
      } else if (status === "ringing") {
        status = "Ringing";
      } else if (status === "accepted") {
        status = "In progress";
      }

      const start = call.createdAt?.toDate?.();
      const dateText = start ? start.toLocaleString() : "Time unavailable";

      let duration = "—";
      if (call.acceptedAt) {
        const startTime = call.acceptedAt.toMillis();
        const endTime = call.endedAt?.toMillis?.() || null;

        if (endTime) {
          const seconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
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

    return onSnapshot(callsQuery, snapshot => {
      snapshot.docChanges().forEach(change => {
        history.set(change.doc.id, change.doc.data());
      });
      refreshHistory();
    }, error => {
      console.error("Call history error:", error);
      const container = document.getElementById("callHistoryList");
      if (container) {
        container.textContent = "Unable to load call history: " + error.message;
      }
    });
  }

  listenToCalls("callerUid");
  listenToCalls("calleeUid");
}

async function getMedia(type) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera and microphone require HTTPS or localhost.");
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === "video"
        ? { facingMode: "user" }
        : false
    });
  } catch (error) {
    console.error("SafeConnect media permission diagnostic:", {
      name: error.name,
      message: error.message,
      origin: location.origin,
      secureContext: window.isSecureContext
    });
    throw new Error(
      `Media permission error: ${error.name || "Unknown"} - ${error.message || "No details"} | Origin: ${location.origin}`
    );
  }
}

function createPeer(type) {
  const state = {
    pc: new RTCPeerConnection(rtcConfig),
    localStream: null,
    remoteStream: new MediaStream(),
    callId: null,
    role: null,
    familyId: null,
    localUid: null,
    remoteDescriptionSet: false,
    pendingCandidates: [],
    unsubCall: null,
    unsubCandidates: null,
    remoteAnswerSet: false,
    type
  };

  state.pc.ontrack = event => {
    event.streams[0].getTracks().forEach(track => {
      state.remoteStream.addTrack(track);
    });
    attachStreams();
  };

  state.pc.onconnectionstatechange = () => {
    if (["failed", "disconnected"].includes(state.pc.connectionState)) {
      showMessage("Connection interrupted. You may need to end and call again.", true);
    }
  };

  return state;
}

async function startCall(user, familyId, calleeUid, type) {
  if (activeCall) throw new Error("A call is already active.");

  const member = membersCache.find(m => m.uid === calleeUid);
  if (!member) throw new Error("Family member not found.");

  showMessage("Requesting microphone and camera permission...");

  const state = createPeer(type);
  state.role = "caller";
  state.localUid = user.uid;
  state.familyId = familyId;
  state.localStream = await getMedia(type);

  state.localStream.getTracks().forEach(track => {
    state.pc.addTrack(track, state.localStream);
  });

  state.pc.onicecandidate = event => {
    if (!event.candidate) return;
    saveCandidate(state, "offerCandidates", event.candidate);
  };

  const offer = await state.pc.createOffer();
  await state.pc.setLocalDescription(offer);

  const callRef = doc(collection(db, "callSessions"));

  state.callId = callRef.id;
  activeCall = state;

  await setDoc(callRef, {
    callerUid: user.uid,
    calleeUid,
    familyId,
    type,
    status: "ringing",
    offer: {
      type: state.pc.localDescription.type,
      sdp: state.pc.localDescription.sdp
    },
    createdAt: serverTimestamp()
  });

  await flushCandidates(state);
  startCallListeners(state);
  renderActiveCall("Calling " + (member.displayName || "Family Member") + "...");
  attachStreams();
  showMessage("Calling...");
}

async function acceptCall(user, callId) {
  if (activeCall) throw new Error("Another call is already active.");

  const callRef = doc(db, "callSessions", callId);
  const callSnap = await getDoc(callRef);

  if (!callSnap.exists()) throw new Error("This call no longer exists.");

  const call = callSnap.data();

  if (call.calleeUid !== user.uid || call.status !== "ringing") {
    throw new Error("This call is no longer available.");
  }

  const state = createPeer(call.type);
  state.callId = callId;
  state.familyId = call.familyId;
  state.role = "callee";
  state.localUid = user.uid;
  activeCall = state;
  try {

  state.localStream = await getMedia(call.type);

  state.localStream.getTracks().forEach(track => {
    state.pc.addTrack(track, state.localStream);
  });

  state.pc.onicecandidate = event => {
    if (event.candidate) {
      saveCandidate(state, "answerCandidates", event.candidate);
    }
  };

  await state.pc.setRemoteDescription(
    new RTCSessionDescription(call.offer)
  );

  state.remoteDescriptionSet = true;
  await flushCandidates(state);

  const answer = await state.pc.createAnswer();
  await state.pc.setLocalDescription(answer);

  await updateDoc(callRef, {
    answer: {
      type: state.pc.localDescription.type,
      sdp: state.pc.localDescription.sdp
    },
    status: "accepted",
    acceptedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  startCallListeners(state);
  renderActiveCall("Connected");
  attachStreams();
  showMessage("Call accepted.");
  } catch (error) {
    if (activeCall === state) cleanupCall();
    throw error;
  }
}

async function rejectCall(callId) {
  await updateDoc(doc(db, "callSessions", callId), {
    status: "rejected",
    updatedAt: serverTimestamp()
  });

  showMessage("Call rejected.");
}

function startCallListeners(state) {
  const callRef = doc(db, "callSessions", state.callId);

  state.unsubCall = onSnapshot(callRef, async snapshot => {
    if (!snapshot.exists()) return;

    const call = snapshot.data();

    if (
      state.role === "caller" &&
      call.status === "accepted" &&
      call.answer &&
      !state.remoteAnswerSet
    ) {
      state.remoteAnswerSet = true;

      try {
        await state.pc.setRemoteDescription(
          new RTCSessionDescription(call.answer)
        );
        state.remoteDescriptionSet = true;
        await flushCandidates(state);
        renderActiveCall("Connected");
      } catch (error) {
        console.error("Remote answer error:", error);
        showMessage(error.message, true);
      }
    }

    if (["ended", "rejected"].includes(call.status)) {
      cleanupCall();
      showMessage(call.status === "rejected" ? "Call rejected." : "Call ended.");
    }
  });

  const remoteCollection = state.role === "caller"
    ? "answerCandidates"
    : "offerCandidates";

  state.unsubCandidates = onSnapshot(
    collection(db, "callSessions", state.callId, remoteCollection),
    snapshot => {
      snapshot.docChanges().forEach(change => {
        if (change.type !== "added") return;

        const data = change.doc.data();
        const candidate = {
          candidate: data.candidate,
          sdpMid: data.sdpMid ?? null,
          sdpMLineIndex: data.sdpMLineIndex ?? null,
          usernameFragment: data.usernameFragment ?? null
        };

        if (state.remoteDescriptionSet) {
          state.pc.addIceCandidate(new RTCIceCandidate(candidate))
            .catch(console.error);
        } else {
          state.pendingCandidates.push(candidate);
        }
      });
    },
    error => console.error("ICE listener:", error)
  );
}

async function saveCandidate(state, collectionName, candidate) {
  const data = candidate.toJSON();

  const candidateData = {
    uid: state.localUid,
    candidate: data.candidate,
    sdpMid: data.sdpMid ?? null,
    sdpMLineIndex: data.sdpMLineIndex ?? null,
    usernameFragment: data.usernameFragment ?? null
  };

  if (!state.callId) {
    state.pendingLocalCandidates ||= [];
    state.pendingLocalCandidates.push({ collectionName, candidateData });
    return;
  }

  await addDoc(
    collection(db, "callSessions", state.callId, collectionName),
    candidateData
  );
}

async function flushCandidates(state) {
  const pending = state.pendingCandidates.splice(0);

  for (const candidate of pending) {
    await state.pc.addIceCandidate(new RTCIceCandidate(candidate));
  }

  const localPending = state.pendingLocalCandidates?.splice(0) || [];

  for (const item of localPending) {
    await addDoc(
      collection(db, "callSessions", state.callId, item.collectionName),
      item.candidateData
    );
  }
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

function toggleMute() {
  if (!activeCall) return;

  const tracks = activeCall.localStream.getAudioTracks();
  tracks.forEach(track => track.enabled = !track.enabled);

  const button = document.querySelector('[data-action="mute"]');
  if (button) button.textContent = tracks[0]?.enabled ? "Mute" : "Unmute";
}

function toggleCamera() {
  if (!activeCall) return;

  const tracks = activeCall.localStream.getVideoTracks();
  tracks.forEach(track => track.enabled = !track.enabled);

  const button = document.querySelector('[data-action="camera"]');
  if (button) button.textContent = tracks[0]?.enabled ? "Camera Off" : "Camera On";
}

function renderActiveCall(status) {
  const area = document.getElementById("activeCallArea");
  if (!area || !activeCall) return;

  area.innerHTML = `
    <div class="active-call">
      <h3>${activeCall.type === "video" ? "Video Call" : "Audio Call"}</h3>
      <p>${status}</p>
      <video id="remoteCallVideo" autoplay playsinline></video>
      <video id="localCallVideo" autoplay muted playsinline></video>
      <div class="call-buttons">
        <button data-action="mute" class="call-audio">Mute</button>
        ${activeCall.type === "video"
          ? '<button data-action="camera" class="call-video">Camera Off</button>'
          : ""}
        <button data-action="end" class="call-reject">End Call</button>
      </div>
    </div>
  `;

  attachStreams();
}

function attachStreams() {
  if (!activeCall) return;

  const remote = document.getElementById("remoteCallVideo");
  const local = document.getElementById("localCallVideo");

  if (remote && remote.srcObject !== activeCall.remoteStream) {
    remote.srcObject = activeCall.remoteStream;
  }

  if (local && local.srcObject !== activeCall.localStream) {
    local.srcObject = activeCall.localStream;
  }

  if (activeCall.type === "audio") {
    if (remote) remote.style.display = "none";
    if (local) local.style.display = "none";
  }
}

function cleanupCall() {
  if (!activeCall) return;

  const state = activeCall;

  state.unsubCall?.();
  state.unsubCandidates?.();

  state.localStream?.getTracks().forEach(track => track.stop());
  state.remoteStream?.getTracks().forEach(track => track.stop());
  state.pc.close();

  activeCall = null;

  const area = document.getElementById("activeCallArea");
  if (area) area.innerHTML = "";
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
