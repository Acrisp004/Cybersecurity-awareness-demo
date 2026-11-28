
import {
  initializeApp,
  getApps
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';

import {
  getAuth,
  setPersistence,
  browserSessionPersistence,
  signInAnonymously
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';

import {
  getDatabase,
  ref,
  set,
  update,
  onValue,
  onDisconnect
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';

import { firebaseConfig } from './firebase-config.js';

// Only track visitors who entered through a classroom invitation.
const startedAt = Number(
  sessionStorage.getItem('cozynest-classroom-opt-in-v1')
);

const invited =
  Number.isFinite(startedAt) &&
  startedAt > 0 &&
  Date.now() >= startedAt &&
  Date.now() - startedAt < 60 * 60 * 1000;

if (invited) {
  // Clearly disclose what the presenter can see.
  const notice = document.createElement('div');
  notice.textContent =
    'Classroom practice: The presenter can see your current ' +
    'page and fictional checkout entries. Do not enter real ' +
    'personal, address, or payment information.';

  Object.assign(notice.style, {
    background: '#f2e9dd',
    color: '#35271d',
    padding: '12px 20px',
    textAlign: 'center',
    fontSize: '14px'
  });

  document.body.prepend(notice);

  const pages = {
    home: 'Browsing products',
    product: 'Viewing product',
    cart: 'Viewing cart',
    checkout: 'Checkout'
  };

  const page =
    pages[document.body.dataset.page] || 'Browsing website';

  const appName = 'cozynest-student';

  const app =
    getApps().find(item => item.name === appName) ||
    initializeApp(firebaseConfig, appName);

  const auth = getAuth(app);
  const database = getDatabase(app);

  async function startPresence() {
    await setPersistence(auth, browserSessionPersistence);

    const credential = await signInAnonymously(auth);
    const visitorId = credential.user.uid;

    const presenceRef = ref(
      database,
      `sitePresence/${visitorId}`
    );

    const sessionData = () => ({
      page,
      startedAt,
      lastSeenAt: Date.now()
    });

    // Detect when Firebase connects or reconnects.
    onValue(ref(database, '.info/connected'), async snapshot => {
      if (snapshot.val() !== true) return;

      try {
        // Arrange cleanup before marking the visitor online.
        await onDisconnect(presenceRef).remove();
        await set(presenceRef, sessionData());
      } catch (error) {
        console.warn('Website presence unavailable.', error);
      }
    });

    // Update the activity timestamp every 30 seconds.
    setInterval(async () => {
      try {
        await update(presenceRef, {
          page,
          lastSeenAt: Date.now()
        });
      } catch (error) {
        console.warn('Presence update unavailable.', error);
      }
    }, 30000);
  }

  startPresence().catch(error => {
    console.warn('Could not start website presence.', error);
  });
}
