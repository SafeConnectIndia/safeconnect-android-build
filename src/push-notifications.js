import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  deleteDoc
} from "firebase/firestore";
import { db } from "./firebase.js";

let activeMember = null;
let listenersAdded = false;

function getInstallationId() {
  let id = localStorage.getItem("safeconnect-installation-id");

  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("safeconnect-installation-id", id);
  }

  return id;
}

async function saveDeviceToken(token) {
  if (!activeMember || !token) return;

  const { uid, familyId } = activeMember;
  const deviceId = `${uid}_${getInstallationId()}`;

  await setDoc(doc(db, "deviceTokens", deviceId), {
    uid,
    familyId,
    token,
    platform: Capacitor.getPlatform(),
    updatedAt: serverTimestamp()
  }, { merge: true });

  console.log("SafeConnect FCM token saved.");
}

export async function initPushNotifications(user) {
  if (!Capacitor.isNativePlatform()) return;

  const memberSnap = await getDoc(doc(db, "familyMembers", user.uid));

  if (!memberSnap.exists() || memberSnap.data().status !== "approved") {
    return;
  }

  activeMember = {
    uid: user.uid,
    familyId: memberSnap.data().familyId
  };

  if (!listenersAdded) {
    await PushNotifications.addListener("registration", async token => {
      try {
        await saveDeviceToken(token.value);
      } catch (error) {
        console.error("FCM token save failed:", error);
      }
    });

    await PushNotifications.addListener("registrationError", error => {
      console.error("FCM registration error:", error);
    });

    listenersAdded = true;
  }

  const permission = await PushNotifications.checkPermissions();

  let receivePermission = permission.receive;

  if (receivePermission === "prompt") {
    const requested = await PushNotifications.requestPermissions();
    receivePermission = requested.receive;
  }

  if (receivePermission !== "granted") {
    console.warn("Notification permission not granted.");
    return;
  }

  await PushNotifications.register();
}

export async function removePushRegistration() {
  if (!activeMember) return;

  const { uid } = activeMember;
  const deviceId = `${uid}_${getInstallationId()}`;

  try {
    await deleteDoc(doc(db, "deviceTokens", deviceId));
  } catch (error) {
    console.error("Could not remove device token:", error);
  }

  activeMember = null;
}
