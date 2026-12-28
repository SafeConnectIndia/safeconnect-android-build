import fs from "node:fs";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from "@firebase/rules-unit-testing";
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  serverTimestamp
} from "firebase/firestore";

const projectId = "safeconnect-175ea";

const testEnv = await initializeTestEnvironment({
  projectId,
  firestore: {
    rules: fs.readFileSync("firestore.rules", "utf8")
  }
});

try {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, "familyMembers/host-test"), {
      status: "approved",
      familyId: "family-test"
    });

    await setDoc(doc(db, "familyMembers/guest-test"), {
      status: "approved",
      familyId: "family-test"
    });

    await setDoc(doc(db, "familyMembers/outsider-test"), {
      status: "approved",
      familyId: "other-family"
    });

    await setDoc(doc(db, "familyMembers/pending-test"), {
      status: "pending",
      familyId: "family-test"
    });
  });

  const hostDb = testEnv.authenticatedContext("host-test").firestore();
  const guestDb = testEnv.authenticatedContext("guest-test").firestore();
  const outsiderDb = testEnv.authenticatedContext("outsider-test").firestore();
  const pendingDb = testEnv.authenticatedContext("pending-test").firestore();

  const callId = "group-rules-test";
  const callRef = doc(hostDb, "groupCalls", callId);

  await assertSucceeds(setDoc(callRef, {
    familyId: "family-test",
    hostUid: "host-test",
    type: "audio",
    status: "ringing",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }));
  console.log("PASS: Approved host can create group call");

  await assertFails(setDoc(doc(pendingDb, "groupCalls", "denied-call"), {
    familyId: "family-test",
    hostUid: "pending-test",
    type: "audio",
    status: "ringing",
    createdAt: serverTimestamp()
  }));
  console.log("PASS: Pending member cannot create group call");

  await assertSucceeds(setDoc(
    doc(hostDb, "groupCalls", callId, "participants", "guest-test"),
    {
      uid: "guest-test",
      status: "invited",
      invitedAt: serverTimestamp()
    }
  ));
  console.log("PASS: Host can invite approved family member");

  await assertSucceeds(updateDoc(
    doc(guestDb, "groupCalls", callId, "participants", "guest-test"),
    {
      status: "joined",
      joinedAt: serverTimestamp()
    }
  ));
  console.log("PASS: Invited member can join");

  await assertSucceeds(getDoc(doc(guestDb, "groupCalls", callId)));
  console.log("PASS: Same-family member can read group call");

  await assertFails(getDoc(doc(outsiderDb, "groupCalls", callId)));
  console.log("PASS: Other-family member cannot read group call");

  await assertSucceeds(updateDoc(callRef, {
    status: "active",
    updatedAt: serverTimestamp()
  }));
  console.log("PASS: Host can activate group call");

  await assertSucceeds(updateDoc(callRef, {
    status: "ended",
    updatedAt: serverTimestamp(),
    endedAt: serverTimestamp()
  }));
  console.log("PASS: Host can end group call");

  console.log("\nALL GROUP CALL RULE TESTS PASSED");
} finally {
  await testEnv.cleanup();
}
