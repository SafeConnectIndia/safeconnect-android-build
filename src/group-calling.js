import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  onSnapshot,
  setDoc,
  updateDoc,
  serverTimestamp
} from "firebase/firestore";

import { Room, RoomEvent } from "livekit-client";
import { auth, db } from "./firebase.js";

const WORKER_URL =
  "https://lingering-sunset-624b.suryanarayana74788.workers.dev";

let groupRoom = null;
let groupUnsubscribe = null;
let currentGroup = null;
let currentUser = null;
let currentFamilyId = null;

export async function initGroupCalling(user, area) {
  currentUser = user;

  const memberSnap = await getDoc(
    doc(db, "familyMembers", user.uid)
  );

  if (!memberSnap.exists() ||
      memberSnap.data().status !== "approved") return;

  currentFamilyId = memberSnap.data().familyId;
  if (!currentFamilyId) return;

  area.insertAdjacentHTML("beforeend", `
    <section class="call-panel" id="safeGroupPanel">
      <hr>
      <h2>Family Group Calling</h2>
      <p>Start an audio or video call with approved family members.</p>

      <div class="call-buttons">
        <button class="call-audio" data-group-action="create"
          data-type="audio">Create Audio Group</button>
        <button class="call-video" data-group-action="create"
          data-type="video">Create Video Group</button>
      </div>

      <div id="groupCallList">
        Loading group calls...
      </div>

      <div id="groupCallMessage" class="message"></div>
      <div id="activeGroupCall"></div>
    </section>
  `);

  const panel = document.getElementById("safeGroupPanel");

  panel.addEventListener("click", async event => {
    const button = event.target.closest("[data-group-action]");
    if (!button || button.disabled) return;

    const action = button.dataset.groupAction;
    button.disabled = true;

    try {
      if (action === "create") {
        await createGroupCall(button.dataset.type);
      }

      if (action === "join") {
        await joinGroupCall(button.dataset.callId);
      }

      if (action === "start") {
        await startGroupCall();
      }

      if (action === "leave") {
        await leaveGroupCall();
      }

      if (action === "end") {
        await endGroupCall(button.dataset.callId);
      }
    } catch (error) {
      console.error("Group Calling:", error);
      groupMessage(error.message || "Group call failed.", true);
    } finally {
      button.disabled = false;
    }
  });

  const groupQuery = query(
    collection(db, "groupCalls"),
    where("familyId", "==", currentFamilyId)
  );

  groupUnsubscribe?.();

  groupUnsubscribe = onSnapshot(groupQuery, async snapshot => {
    try {
      const entries = await Promise.all(
        snapshot.docs.map(async item => {
          const call = item.data();

          if (!["ringing", "active"].includes(call.status)) {
            return null;
          }

          const participantSnap = await getDoc(
            doc(db, "groupCalls", item.id,
              "participants", user.uid)
          );

          if (!participantSnap.exists()) return null;

          const participant = participantSnap.data();

          if (!["invited", "joined"].includes(participant.status)) {
            return null;
          }

          return {
            id: item.id,
            ...call,
            participantStatus: participant.status
          };
        })
      );

      renderGroupList(entries.filter(Boolean));
    } catch (error) {
      console.error("Group list:", error);
      groupMessage(error.message, true);
    }
  }, error => {
    console.error("Group listener:", error);
    groupMessage("Unable to load group invitations: " + error.message, true);
  });
}

async function createGroupCall(type) {
  const membersSnap = await getDocs(query(
    collection(db, "familyMembers"),
    where("familyId", "==", currentFamilyId),
    where("status", "==", "approved")
  ));

  if (membersSnap.empty) {
    throw new Error("No approved family members found.");
  }

  const callRef = doc(collection(db, "groupCalls"));

  await setDoc(callRef, {
    familyId: currentFamilyId,
    hostUid: currentUser.uid,
    type,
    status: "ringing",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  for (const member of membersSnap.docs) {
    await setDoc(
      doc(db, "groupCalls", callRef.id,
        "participants", member.id),
      {
        uid: member.id,
        status: "invited",
        invitedAt: serverTimestamp()
      }
    );
  }

  groupMessage(
    "Group invitation created. Approved family members can now join."
  );
}

function renderGroupList(entries) {
  const area = document.getElementById("groupCallList");
  if (!area) return;

  if (!entries.length) {
    area.innerHTML = "<p>No active group invitations.</p>";
    return;
  }

  area.innerHTML = entries.map(call => {
    const isHost = call.hostUid === currentUser.uid;
    const isJoined = call.participantStatus === "joined";

    return `
      <div class="call-member">
        <strong>${call.type === "video" ? "Video" : "Audio"} Group Call</strong>
        <p>Status: ${escapeGroupHTML(call.status)}</p>
        <p>${isHost ? "Hosted by you" : "Family invitation"}</p>
        <p>Your status: ${escapeGroupHTML(call.participantStatus)}</p>

        ${!isJoined ? `
          <button class="call-audio"
            data-group-action="join"
            data-call-id="${escapeGroupHTML(call.id)}">
            Join Group
          </button>
        ` : ""}

        ${isHost && isJoined && call.status === "ringing" ? `
          <button class="call-video" data-group-action="start">
            Start Group Call
          </button>
        ` : ""}

        ${isHost ? `
          <button class="call-reject"
            data-group-action="end"
            data-call-id="${escapeGroupHTML(call.id)}">End Group Call</button>
        ` : ""}
      </div>
    `;
  }).join("");
}

async function joinGroupCall(groupCallId) {
  if (groupRoom) {
    throw new Error("You are already in a group call.");
  }

  const callRef = doc(db, "groupCalls", groupCallId);
  const callSnap = await getDoc(callRef);

  if (!callSnap.exists()) throw new Error("Group call not found.");

  const call = callSnap.data();

  if (call.familyId !== currentFamilyId ||
      !["ringing", "active"].includes(call.status)) {
    throw new Error("This group call is no longer available.");
  }

  const participantRef = doc(
    db, "groupCalls", groupCallId,
    "participants", currentUser.uid
  );

  const participantSnap = await getDoc(participantRef);

  if (!participantSnap.exists() ||
      !["invited", "joined"].includes(participantSnap.data().status)) {
    throw new Error("You are not invited to this group call.");
  }

  if (participantSnap.data().status === "invited") {
    await updateDoc(participantRef, {
      status: "joined",
      joinedAt: serverTimestamp()
    });
  }

  const idToken = await auth.currentUser.getIdToken();

  const response = await fetch(`${WORKER_URL}/group-token`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ groupCallId })
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "Unable to get group token.");
  }

  currentGroup = {
    id: groupCallId,
    hostUid: call.hostUid,
    type: call.type,
    status: call.status
  };

  const room = new Room();
  groupRoom = room;

  renderActiveGroupCall();

  room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
    const container = document.getElementById("groupRemoteMedia");
    if (!container) return;

    const element = track.attach();
    element.dataset.participant = participant.identity;
    container.appendChild(element);
  });

  room.on(RoomEvent.TrackUnsubscribed, track => {
    track.detach().forEach(element => element.remove());
  });

  room.on(RoomEvent.Disconnected, () => {
    if (groupRoom === room) {
      groupRoom = null;
      currentGroup = null;
      const active = document.getElementById("activeGroupCall");
      if (active) active.innerHTML = "";
    }
  });

  try {
    await room.connect(result.serverUrl, result.token);
    await room.localParticipant.setMicrophoneEnabled(true);

    if (call.type === "video") {
      await room.localParticipant.setCameraEnabled(true);

      const localContainer = document.getElementById("groupLocalMedia");
      room.localParticipant.videoTrackPublications.forEach(publication => {
        if (publication.track && localContainer) {
          localContainer.appendChild(publication.track.attach());
        }
      });
    }

    groupMessage("Connected to Family Group Call.");
  } catch (error) {
    groupRoom = null;
    currentGroup = null;
    await room.disconnect();
    throw error;
  }
}

async function startGroupCall() {
  if (!currentGroup ||
      currentGroup.hostUid !== currentUser.uid) {
    throw new Error("Only the host can start this call.");
  }

  const callRef = doc(db, "groupCalls", currentGroup.id);
  const snap = await getDoc(callRef);

  if (!snap.exists() || snap.data().status !== "ringing") {
    throw new Error("Group call cannot be started.");
  }

  await updateDoc(callRef, {
    status: "active",
    updatedAt: serverTimestamp()
  });

  currentGroup.status = "active";
  groupMessage("Group call is now active.");
}

async function leaveGroupCall() {
  if (!currentGroup) return;

  const id = currentGroup.id;
  const room = groupRoom;

  await updateDoc(
    doc(db, "groupCalls", id, "participants", currentUser.uid),
    {
      status: "left",
      leftAt: serverTimestamp()
    }
  );

  groupRoom = null;
  currentGroup = null;

  if (room) await room.disconnect();

  const active = document.getElementById("activeGroupCall");
  if (active) active.innerHTML = "";

  groupMessage("You left the group call.");
}

async function endGroupCall(groupCallId) {
  if (!groupCallId) throw new Error("Group call ID is missing.");

  const callRef = doc(db, "groupCalls", groupCallId);
  const callSnap = await getDoc(callRef);

  if (!callSnap.exists()) throw new Error("Group call not found.");

  const call = callSnap.data();

  if (call.hostUid !== currentUser.uid) {
    throw new Error("Only the host can end this group call.");
  }

  if (!["ringing", "active"].includes(call.status)) {
    throw new Error("This group call has already ended.");
  }

  await updateDoc(callRef, {
    status: "ended",
    updatedAt: serverTimestamp(),
    endedAt: serverTimestamp()
  });

  if (currentGroup?.id === groupCallId) {
    const room = groupRoom;
    groupRoom = null;
    currentGroup = null;
    if (room) await room.disconnect();
  }

  const active = document.getElementById("activeGroupCall");
  if (active) active.innerHTML = "";

  groupMessage("Group call ended.");
}

function renderActiveGroupCall() {
  const area = document.getElementById("activeGroupCall");
  if (!area) return;

  area.innerHTML = `
    <div class="active-call">
      <h3>Live Family Group Call</h3>
      <p>${currentGroup.type === "video" ? "Video" : "Audio"} call</p>
      <div id="groupRemoteMedia"></div>
      <div id="groupLocalMedia"></div>
      <div class="call-buttons">
        <button class="call-audio" id="groupMute">Mute</button>
        ${currentGroup.type === "video" ? `
          <button class="call-video" id="groupCamera">Camera Off</button>
        ` : ""}
        <button class="call-reject"
          data-group-action="leave">Leave Group</button>
      </div>
    </div>
  `;

  document.getElementById("groupMute").onclick = async event => {
    if (!groupRoom) return;
    const enabled = groupRoom.localParticipant.isMicrophoneEnabled;
    await groupRoom.localParticipant.setMicrophoneEnabled(!enabled);
    event.target.textContent = enabled ? "Unmute" : "Mute";
  };

  const cameraButton = document.getElementById("groupCamera");

  if (cameraButton) {
    cameraButton.onclick = async event => {
      if (!groupRoom) return;
      const enabled = groupRoom.localParticipant.isCameraEnabled;
      await groupRoom.localParticipant.setCameraEnabled(!enabled);
      event.target.textContent = enabled ? "Camera On" : "Camera Off";
    };
  }
}

function groupMessage(message, error = false) {
  const area = document.getElementById("groupCallMessage");
  if (!area) return;

  area.textContent = message;
  area.className = error ? "message error" : "message";
}

function escapeGroupHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}
