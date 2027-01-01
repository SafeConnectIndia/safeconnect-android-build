import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  updateProfile
} from "firebase/auth";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
  Timestamp,
  query,
  where
} from "firebase/firestore";

import { auth, db } from "./firebase.js";
import { initCalling } from "./calling.js";
import { initGroupCalling } from "./group-calling.js";
import { initPushNotifications, removePushRegistration } from "./push-notifications.js";
import "./style.css";
import { initPhoneTab } from "./phone-ui.js";

const root = document.getElementById("app");
const PRIMARY_ADMIN_UID = "coZ6AbqqX0Yo6VUUDRyjsFbSlkp2";

let mode = "login";
let loading = false;
let presenceTimer = null;
let membersRefreshTimer = null;

function renderAuth() {
  root.innerHTML = `
    <main class="page">
      <section class="auth-card">
        <div class="logo">S</div>
        <h1>SafeConnect</h1>
        <p class="tagline">Stay Connected. Stay Safe.</p>

        <div class="tabs">
          <button id="loginTab" class="${mode === "login" ? "active" : ""}">Login</button>
          <button id="registerTab" class="${mode === "register" ? "active" : ""}">Create Account</button>
        </div>

        <form id="authForm">
          ${mode === "register" ? `
            <label>Full name</label>
            <input id="fullName" type="text" placeholder="Enter your full name" required>
          ` : ""}

          <label>Email address</label>
          <input id="email" type="email" placeholder="Enter your email" required>

          <label>Password</label>
          <input id="password" type="password" placeholder="Enter password (minimum 6 characters)" minlength="6" required>

          <button class="primary" type="submit" ${loading ? "disabled" : ""}>
            ${loading ? "Please wait..." : mode === "login" ? "Login" : "Create Account"}
          </button>
          <p id="message" class="message"></p>
        </form>

        <p class="secure">🔒 Your account is protected by Firebase Authentication.</p>
      </section>
      <footer>© ${new Date().getFullYear()} SafeConnect</footer>
    </main>
  `;

  document.getElementById("loginTab").onclick = () => {
    mode = "login";
    renderAuth();
  };

  document.getElementById("registerTab").onclick = () => {
    mode = "register";
    renderAuth();
  };

  document.getElementById("authForm").onsubmit = handleAuth;
}

async function handleAuth(event) {
  event.preventDefault();
  if (loading) return;

  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;
  const message = document.getElementById("message");

  loading = true;
  message.textContent = "Please wait...";
  message.className = "message";

  try {
    if (mode === "register") {
      const fullName = document.getElementById("fullName").value.trim();
      if (!fullName) throw new Error("Please enter your full name.");

      const result = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(result.user, { displayName: fullName });
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
  } catch (error) {
    loading = false;
    message.textContent = friendlyError(error.code) || error.message;
    message.className = "message error";
  }
}

function friendlyError(code) {
  const errors = {
    "auth/email-already-in-use": "This email is already registered.",
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/weak-password": "Password must contain at least 6 characters.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/network-request-failed": "Network error. Please try again.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/operation-not-allowed": "Email/Password sign-in is not enabled in Firebase."
  };
  return errors[code];
}

async function renderDashboard(user) {
  root.innerHTML = `
    <main class="page">
      <section class="dashboard">
        <div class="top">
          <div class="logo small">S</div>
          <button id="logout" class="logout">Logout</button>
        </div>

        <div class="app-heading">
          <div><p class="eyebrow">PRIVATE FAMILY NETWORK</p><h1>SafeConnect</h1><p class="tagline">Stay Connected. Stay Safe.</p></div>
          <button id="logout" class="logout">Logout</button>
        </div>
        <nav class="bottom-tabs" aria-label="Main navigation">
          <button id="phoneTab" class="bottom-tab active" type="button"><span>⌕</span>Phone</button>
          <button id="safetyTab" class="bottom-tab" type="button"><span>⌂</span>SafeConnect</button>
        </nav>
        <section id="phoneScreen" class="screen active" aria-label="Phone">
          <div id="phoneApp"></div>
        </section>
        <section id="safetyScreen" class="screen" aria-label="SafeConnect">
          <div class="profile compact-profile">
            <div class="avatar">${escapeHTML((user.displayName || user.email || "S").charAt(0).toUpperCase())}</div>
            <div><h2>${escapeHTML(user.displayName || "SafeConnect Member")}</h2><p>${escapeHTML(user.email || "")}</p><span class="status">Account authenticated</span></div>
          </div>
          <div id="familyArea" class="notice">Loading family details...</div>
        </section>
      </section>
    </main>
  `;

  const switchScreen = screen => {
    const phone = screen === "phone";
    document.getElementById("phoneScreen").classList.toggle("active", phone);
    document.getElementById("safetyScreen").classList.toggle("active", !phone);
    document.getElementById("phoneTab").classList.toggle("active", phone);
    document.getElementById("safetyTab").classList.toggle("active", !phone);
  };
  document.getElementById("phoneTab").onclick = () => switchScreen("phone");
  document.getElementById("safetyTab").onclick = () => switchScreen("safety");
  initPhoneTab(document.getElementById("phoneApp"));

  document.getElementById("logout").onclick = async () => {
    await removePushRegistration();
    await updateMyPresence(user, "offline");
    await signOut(auth);
  };

  const familyArea = document.getElementById("familyArea");

  try {
    if (user.uid === PRIMARY_ADMIN_UID) {
      await renderAdminArea(user, familyArea);
    } else {
      await renderMemberArea(user, familyArea);
    }

    await initCalling(user, familyArea);
    await initGroupCalling(user, familyArea);

  } catch (error) {
    console.error(error);
    familyArea.innerHTML = `
      <strong>Unable to load family details</strong>
      <p>${escapeHTML(error.message)}</p>
    `;
  }
}

async function renderAdminArea(user, area) {
  const memberRef = doc(db, "familyMembers", user.uid);
  const memberSnap = await getDoc(memberRef);

  if (!memberSnap.exists()) {
    area.innerHTML = `
      <h2>Create Your Family</h2>
      <p>Create your private family network on SafeConnect.</p>
      <form id="familyForm">
        <label>Family Name</label>
        <input id="familyName" type="text"
          placeholder="Example: Bodakunta Family"
          maxlength="60" required>
        <button class="primary" type="submit">Create Family</button>
        <p id="familyMessage" class="message"></p>
      </form>
    `;

    document.getElementById("familyForm").onsubmit = async event => {
      event.preventDefault();

      const button = event.target.querySelector("button");
      const message = document.getElementById("familyMessage");
      const familyName = document.getElementById("familyName").value.trim();

      if (!familyName) return;

      button.disabled = true;
      button.textContent = "Creating family...";

      try {
        const familyRef = doc(collection(db, "families"));
        const batch = writeBatch(db);

        batch.set(familyRef, {
          name: familyName,
          ownerUid: user.uid,
          ownerEmail: user.email,
          createdAt: serverTimestamp(),
          status: "active"
        });

        batch.set(memberRef, {
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || "Family Admin",
          familyId: familyRef.id,
          role: "admin",
          status: "approved",
          joinedAt: serverTimestamp()
        });

        await batch.commit();
        await renderDashboard(user);
      } catch (error) {
        console.error(error);
        message.textContent = error.message || "Could not create family.";
        message.className = "message error";
        button.disabled = false;
        button.textContent = "Create Family";
      }
    };
    return;
  }

  const member = memberSnap.data();
  const familyRef = doc(db, "families", member.familyId);
  const familySnap = await getDoc(familyRef);

  if (!familySnap.exists()) {
    area.textContent = "Family record not found.";
    return;
  }

  const family = familySnap.data();

  area.innerHTML = `
    <strong>My Family</strong>
    <h2>${escapeHTML(family.name)}</h2>
    <p>Role: Family Admin</p>
    <p>Family ID: ${escapeHTML(member.familyId)}</p>
    <span class="status">Family active</span>

    <hr>
    <h3>Family Invitation</h3>
    <p>Create a code and share it privately with your family members.</p>
    <button id="createInvite" class="primary">Generate Invitation Code</button>
    <p id="inviteMessage" class="message"></p>
    <div id="inviteResult"></div>

    <hr>
    <h3>Family Join Requests</h3>
    <div id="requestsArea">Loading requests...</div>

    <hr>
    <h3>Family Members</h3>
    <div id="membersArea">Loading family members...</div>
  `;

  document.getElementById("createInvite").onclick = async event => {
    const button = event.currentTarget;
    const message = document.getElementById("inviteMessage");
    const result = document.getElementById("inviteResult");

    button.disabled = true;
    button.textContent = "Generating...";

    try {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const code = Array.from(bytes, byte =>
        byte.toString(16).padStart(2, "0")
      ).join("").toUpperCase();

      const expiresAt = Timestamp.fromDate(
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      );

      await setDoc(doc(db, "invites", code), {
        familyId: member.familyId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        expiresAt,
        active: true
      });

      result.innerHTML = `
        <div class="profile">
          <p>Your invitation code</p>
          <h2>${code}</h2>
          <p>Valid for 7 days.</p>
          <button id="copyInvite" class="primary">Copy Code</button>
        </div>
      `;

      document.getElementById("copyInvite").onclick = async () => {
        try {
          await navigator.clipboard.writeText(code);
          message.textContent = "Invitation code copied.";
          message.className = "message";
        } catch {
          message.textContent = "Please select and copy the code manually: " + code;
          message.className = "message";
        }
      };

      message.textContent = "Invitation code created successfully.";
      message.className = "message";
    } catch (error) {
      console.error(error);
      message.textContent = error.message || "Could not create invitation.";
      message.className = "message error";
    } finally {
      button.disabled = false;
      button.textContent = "Generate Invitation Code";
    }
  };

  await loadJoinRequests(member.familyId, document.getElementById("requestsArea"));
  const membersContainer = document.getElementById("membersArea");
  await loadFamilyMembers(member.familyId, membersContainer, user.uid);

  if (membersRefreshTimer) clearInterval(membersRefreshTimer);
  membersRefreshTimer = setInterval(() => {
    loadFamilyMembers(member.familyId, membersContainer, user.uid)
      .catch(console.error);
  }, 30000);
}

async function loadJoinRequests(familyId, container) {
  const requestsQuery = query(
    collection(db, "joinRequests"),
    where("familyId", "==", familyId),
    where("status", "==", "pending")
  );

  const snapshot = await getDocs(requestsQuery);

  if (snapshot.empty) {
    container.innerHTML = "<p>No pending join requests.</p>";
    return;
  }

  container.innerHTML = snapshot.docs.map(item => {
    const request = item.data();
    return `
      <div class="profile">
        <h3>${escapeHTML(request.displayName || "New Member")}</h3>
        <p>${escapeHTML(request.email || "")}</p>
        <p>Status: Pending approval</p>
        <button class="primary approveMember" data-uid="${escapeHTML(item.id)}">
          Approve Member
        </button>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".approveMember").forEach(button => {
    button.onclick = async () => {
      const uid = button.dataset.uid;
      button.disabled = true;
      button.textContent = "Approving...";

      try {
        const requestRef = doc(db, "joinRequests", uid);
        const requestSnap = await getDoc(requestRef);

        if (!requestSnap.exists()) {
          throw new Error("Join request no longer exists.");
        }

        const request = requestSnap.data();

        if (request.familyId !== familyId || request.status !== "pending") {
          throw new Error("This request is no longer pending.");
        }

        const batch = writeBatch(db);

        batch.set(doc(db, "familyMembers", uid), {
          uid,
          email: request.email,
          displayName: request.displayName || "Family Member",
          familyId,
          role: "member",
          status: "approved",
          joinedAt: serverTimestamp()
        });

        batch.update(requestRef, {
          status: "approved",
          approvedAt: serverTimestamp()
        });

        await batch.commit();
        await loadJoinRequests(familyId, container);
      } catch (error) {
        console.error(error);
        alert(error.message || "Could not approve member.");
        button.disabled = false;
        button.textContent = "Approve Member";
      }
    };
  });
}


async function loadFamilyMembers(familyId, container, adminUid) {
  const membersQuery = query(
    collection(db, "familyMembers"),
    where("familyId", "==", familyId),
    where("status", "==", "approved")
  );

  const snapshot = await getDocs(membersQuery);
  const presenceQuery = query(
    collection(db, "presence"),
    where("familyId", "==", familyId)
  );
  const presenceSnapshot = await getDocs(presenceQuery);
  const presenceMap = new Map(
    presenceSnapshot.docs.map(item => [item.id, item.data()])
  );

  if (snapshot.empty) {
    container.innerHTML = "<p>No family members found.</p>";
    return;
  }

  const members = snapshot.docs.map(item => ({
    uid: item.id,
    ...item.data()
  }));

  members.sort((a, b) =>
    (a.displayName || "").localeCompare(b.displayName || "")
  );

  container.innerHTML = members.map(member => `
    <div class="profile">
      <div class="avatar">
        ${escapeHTML((member.displayName || member.email || "S").charAt(0).toUpperCase())}
      </div>
      <h3>${escapeHTML(member.displayName || "Family Member")}</h3>
      <p>${escapeHTML(member.email || "")}</p>
      <p>Role: ${escapeHTML(member.role || "member")}</p>
      <p>Status: ${
        (() => {
          const presence = presenceMap.get(member.uid);
          const lastSeen = presence?.lastSeen?.toDate
            ? presence.lastSeen.toDate().getTime()
            : 0;
          const online = presence?.state === "online"
            && Date.now() - lastSeen < 60000;
          return online ? "🟢 Online" : "⚪ Offline";
        })()
      }</p>
      <span class="status">${escapeHTML(member.status || "unknown")}</span>
      ${adminUid && member.uid !== adminUid ? `
        <button class="logout removeMember"
          data-uid="${escapeHTML(member.uid)}">
          Remove Member
        </button>
      ` : `
        <p>Primary Family Admin</p>
      `}
    </div>
  `).join("");

  container.querySelectorAll(".removeMember").forEach(button => {
    button.onclick = async () => {
      const uid = button.dataset.uid;

      if (!confirm("Are you sure you want to remove this family member?")) {
        return;
      }

      button.disabled = true;
      button.textContent = "Removing...";

      try {
        const batch = writeBatch(db);

        batch.delete(doc(db, "familyMembers", uid));
        batch.delete(doc(db, "joinRequests", uid));

        await batch.commit();

        await loadFamilyMembers(familyId, container, adminUid);
      } catch (error) {
        console.error(error);
        alert(error.message || "Could not remove member.");
        button.disabled = false;
        button.textContent = "Remove Member";
      }
    };
  });
}

async function renderMemberArea(user, area) {
  const memberRef = doc(db, "familyMembers", user.uid);
  const memberSnap = await getDoc(memberRef);

  if (memberSnap.exists() && memberSnap.data().status === "approved") {
    const member = memberSnap.data();
    const familySnap = await getDoc(doc(db, "families", member.familyId));
    const familyName = familySnap.exists()
      ? familySnap.data().name
      : "Your Family";

    area.innerHTML = `
      <strong>Family Membership</strong>
      <h2>${escapeHTML(familyName)}</h2>
      <p>Role: Family Member</p>
      <p>Status: Approved</p>
      <span class="status">You are connected to your family.</span>
      <hr>
      <h3>Family Members</h3>
      <div id="memberFamilyList">Loading members...</div>
    `;

    const list = document.getElementById("memberFamilyList");
    await loadFamilyMembers(member.familyId, list, null);

    if (membersRefreshTimer) clearInterval(membersRefreshTimer);
    membersRefreshTimer = setInterval(() => {
      loadFamilyMembers(member.familyId, list, null)
        .catch(console.error);
    }, 30000);
    return;
  }

  const requestRef = doc(db, "joinRequests", user.uid);
  const requestSnap = await getDoc(requestRef);

  if (requestSnap.exists()) {
    const request = requestSnap.data();

    if (request.status === "pending") {
      area.innerHTML = `
        <h2>Join Request Submitted</h2>
        <p>Your request is waiting for approval from your Family Admin.</p>
        <span class="status">Pending approval</span>
      `;
      return;
    }

    if (request.status === "rejected") {
      area.innerHTML = `
        <h2>Request Not Approved</h2>
        <p>Please contact your Family Admin for help.</p>
      `;
      return;
    }
  }

  area.innerHTML = `
    <h2>Join Your Family</h2>
    <p>Enter the invitation code shared by your Family Admin.</p>
    <form id="joinForm">
      <label>Invitation Code</label>
      <input id="inviteCode" type="text"
        placeholder="Enter your invitation code"
        maxlength="32" required>
      <button class="primary" type="submit">Send Join Request</button>
      <p id="joinMessage" class="message"></p>
    </form>
  `;

  document.getElementById("joinForm").onsubmit = async event => {
    event.preventDefault();

    const button = event.target.querySelector("button");
    const message = document.getElementById("joinMessage");
    const code = document.getElementById("inviteCode").value.trim().toUpperCase();

    button.disabled = true;
    button.textContent = "Checking code...";

    try {
      const inviteSnap = await getDoc(doc(db, "invites", code));

      if (!inviteSnap.exists()) {
        throw new Error("Invalid invitation code.");
      }

      const invite = inviteSnap.data();

      if (!invite.active || !invite.expiresAt || invite.expiresAt.toDate() <= new Date()) {
        throw new Error("This invitation code has expired or is inactive.");
      }

      await setDoc(requestRef, {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || "Family Member",
        familyId: invite.familyId,
        inviteCode: code,
        status: "pending",
        createdAt: serverTimestamp()
      });

      area.innerHTML = `
        <h2>Join Request Submitted</h2>
        <p>Your Family Admin must approve your request.</p>
        <span class="status">Pending approval</span>
      `;
    } catch (error) {
      console.error(error);
      message.textContent = error.message || "Could not submit join request.";
      message.className = "message error";
      button.disabled = false;
      button.textContent = "Send Join Request";
    }
  };
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

async function updateMyPresence(user, state) {
  const memberSnap = await getDoc(doc(db, "familyMembers", user.uid));

  if (!memberSnap.exists() || memberSnap.data().status !== "approved") {
    return;
  }

  await setDoc(doc(db, "presence", user.uid), {
    uid: user.uid,
    familyId: memberSnap.data().familyId,
    state,
    lastSeen: serverTimestamp()
  }, { merge: true });
}

async function startPresence(user) {
  if (presenceTimer) clearInterval(presenceTimer);

  await updateMyPresence(user, "online");

  presenceTimer = setInterval(() => {
    updateMyPresence(user, "online").catch(console.error);
  }, 25000);
}

onAuthStateChanged(auth, async user => {
  loading = false;

  if (membersRefreshTimer) {
    clearInterval(membersRefreshTimer);
    membersRefreshTimer = null;
  }

  if (user) {
    try {
      await startPresence(user);
    } catch (error) {
      console.error("Presence update failed:", error);
    }
    initPushNotifications(user).catch(error => console.error("Push initialization failed:", error));
    renderDashboard(user);
  } else {
    if (presenceTimer) clearInterval(presenceTimer);
    presenceTimer = null;
    renderAuth();
  }
});
