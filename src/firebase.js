import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getDatabase } from "firebase/database";

const firebaseConfig = {
  apiKey: "AIzaSyD3AzQic1meKQU9gEszmOuH9cNqxZDnkYQ",
  authDomain: "safeconnect-175ea.firebaseapp.com",
  databaseURL: "https://safeconnect-175ea-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "safeconnect-175ea",
  storageBucket: "safeconnect-175ea.firebasestorage.app",
  messagingSenderId: "2983615709",
  appId: "1:2983615709:web:f0491e2084e8b492bf4f34",
  measurementId: "G-YE8WSM3230"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const rtdb = getDatabase(app);
