// Presenter-only, Google-authenticated dashboard for fictional  data.
// Google sign-in is already enabled on the user's Firebase project.
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getDatabase, ref, onValue } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const database = getDatabase(app);
const login = document.getElementById('google-login');
const logout = document.getElementById('google-logout');
const uid = document.getElementById('instructor-uid');
const status = document.getElementById('dashboard-status');
const sessions = document.getElementById('session-list');
const count = document.getElementById('session-count');
const signedIn = document.getElementById('signed-in');
const say = message => { status.textContent = message; };
let unsubscribe = null;
let lastRows = [];
const labels = [
  ['fullName','Full name'], ['email','Email'], ['phone','Phone'],
  ['street','Street address'], ['city','City'], ['state','State'],
  ['zip','ZIP code'], ['cardCode','Card number'], ['expiry','Card expiration']
];

function render(records) {
  sessions.replaceChildren();
  count.textContent = String(records.length);
  if (!records.length) {
    const p = document.createElement('p');
    p.textContent = 'No active User sessions.';
    p.className = 'muted';
    sessions.append(p);
    return;
  }
  for (const [sessionId, record] of records) {
    const card = document.createElement('section');
    card.className = 'session';
    const heading = document.createElement('h3');
    heading.textContent = 'User session ' + sessionId.slice(0,8);
    const meta = document.createElement('p');
    meta.className = 'muted';
    const time = record.updatedAt ? new Date(record.updatedAt).toLocaleTimeString() : 'Unknown';
    meta.textContent = 'Updated ' + time + ' · ' + (record.status || 'editing');
    card.append(heading, meta);
    const dl = document.createElement('dl');
    dl.className = 'field-grid';
    for (const [id, label] of labels) {
      const item = record.fields?.[id] || {};
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = typeof item.value === 'string' && item.value.length ? item.value :
        Number(item.length) > 0 ? `Typing… (${item.length} characters)` : '—';
      dl.append(dt, dd);
    }
    card.append(dl);
    sessions.append(card);
  }
}
login.addEventListener('click', async () => {
  login.disabled = true;
  say('Signing in with Google…');
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (e) { say('Google sign-in failed. Check pop-up blocking and Authorized domains in Firebase.'); }
  finally { login.disabled = false; }
});
logout.addEventListener('click', async () => { await signOut(auth); });

onAuthStateChanged(auth, user => {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  render([]);
  login.hidden = !!user;
  signedIn.hidden = !user;
  if (!user) {
    uid.textContent = '';
    say('Sign in using Google to get your presenter UID.');
    return;
  }
  uid.textContent = user.uid;
  say('Signed in. Checking Firebase database rules…');
  // Publishing a rule pinned to this UID is REQUIRED for the read to succeed.
  unsubscribe = onValue(ref(database, 'classroomSessions'), snap => {
  const rows = Object.entries(snap.val() || {}).sort(([,a],[,b]) => (b.updatedAt||0) - (a.updatedAt||0));
    render(rows);
    say('Connected to Firebase · Live updates on');
  }, error => {
    render([]);
    say('Signed in, but reading is blocked. Copy the UID above into firebase-rules.json and publish those rules.');
  });
});

/* Presenter invitation controls */

const inviteTools = document.getElementById('invitation-tools');
const generateInvite = document.getElementById('generate-invite');
const inviteStatus = document.getElementById('invite-status');
const inviteResult = document.getElementById('invite-result');
const inviteUrl = document.getElementById('invite-url');
const inviteExpiry = document.getElementById('invite-expiry');
const copyInvite = document.getElementById('copy-invite');
const revokeInvite = document.getElementById('revoke-invite');

const PRESENTER_UID = 'uf3pslQ1hOTtsU7m2ezX0OQSPg53';

onAuthStateChanged(auth, user => {
  const authorized = user?.uid === PRESENTER_UID;

  inviteTools.hidden = !authorized;
  generateInvite.disabled = !authorized;

  inviteResult.hidden = true;
  inviteUrl.value = '';
  copyInvite.disabled = true;
  revokeInvite.disabled = true;

  inviteStatus.textContent = authorized
    ? 'Ready to generate a 60-minute invitation.'
    : 'Sign in as the presenter to manage invitations.';
});

generateInvite.addEventListener('click', async () => {
  const user = auth.currentUser;

  if (!user || user.uid !== PRESENTER_UID) {
    inviteStatus.textContent = 'Presenter sign-in required.';
    return;
  }

  generateInvite.disabled = true;
  inviteStatus.textContent = 'Generating invitation...';

  try {
    const idToken = await user.getIdToken();

    const response = await fetch('/api/admin/invitations', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${idToken}`
      },
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }

    const data = await response.json();

    inviteUrl.value = data.url;
    inviteExpiry.textContent =
      'Expires: ' + new Date(data.expiresAt).toLocaleString();

    inviteResult.hidden = false;
    copyInvite.disabled = false;

    // Allow the presenter to revoke this generated invitation.
    revokeInvite.disabled = false;

    inviteStatus.textContent = 'Invitation generated successfully.';
    
    void loadActiveInvitations();

  } catch (error) {
    inviteStatus.textContent =
      'Could not generate invitation: ' + error.message;
  } finally {
    generateInvite.disabled =
      auth.currentUser?.uid !== PRESENTER_UID;
  }
});

copyInvite.addEventListener('click', async () => {
  if (!inviteUrl.value) return;

  try {
    await navigator.clipboard.writeText(inviteUrl.value);
    inviteStatus.textContent = 'Invitation link copied.';
  } catch {
    inviteUrl.select();
    inviteStatus.textContent =
      'Select and copy the invitation link manually.';
  }
});


/* Revoke generated invitation */

revokeInvite.addEventListener('click', async () => {
  const user = auth.currentUser;

  if (!user || user.uid !== PRESENTER_UID) {
    inviteStatus.textContent = 'Presenter sign-in required.';
    return;
  }

  if (!inviteUrl.value) return;

  let token;

  try {
    const link = new URL(inviteUrl.value);

    if (link.origin !== window.location.origin) {
      throw new Error('Invalid invitation origin');
    }

    const match = link.pathname.match(
      /^\/invite\/([A-Za-z0-9_-]{43})$/
    );

    if (!match) {
      throw new Error('Invalid invitation link');
    }

    token = match[1];
  } catch {
    inviteStatus.textContent = 'Invalid invitation link.';
    return;
  }

  revokeInvite.disabled = true;
  inviteStatus.textContent = 'Revoking invitation...';

  try {
    const idToken = await user.getIdToken();

    const response = await fetch(
      '/api/admin/invitations/revoke',
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ token }),
        cache: 'no-store'
      }
    );

    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }

    const result = await response.json();

    if (result.revoked !== true) {
      throw new Error('Revocation was not confirmed');
    }

    inviteUrl.value = '';
    inviteExpiry.textContent = '';
    inviteResult.hidden = true;
    copyInvite.disabled = true;

    inviteStatus.textContent =
      'Invitation revoked successfully.';
  } catch (error) {
    inviteStatus.textContent =
      'Could not revoke invitation: ' + error.message;

    revokeInvite.disabled =
      auth.currentUser?.uid !== PRESENTER_UID;
  }
});

/* Active website sessions */

const presencePanel =
  document.getElementById('site-presence-panel');
const presenceCount =
  document.getElementById('site-presence-count');
const presenceStatus =
  document.getElementById('site-presence-status');
const presenceList =
  document.getElementById('site-presence-list');

let presenceUnsubscribe = null;
let presenceRecords = {};

// Visitors must have checked in within the last 90 seconds.
const ACTIVE_WINDOW_MS = 90000;

function renderWebsitePresence() {
  if (auth.currentUser?.uid !== PRESENTER_UID) return;

  const now = Date.now();

  const activeVisitors = Object.entries(presenceRecords)
    .filter(([, record]) =>
      record &&
      Number.isFinite(record.lastSeenAt) &&
      record.lastSeenAt <= now &&
      now - record.lastSeenAt < ACTIVE_WINDOW_MS
    )
    .sort((a, b) =>
      b[1].lastSeenAt - a[1].lastSeenAt
    );

  presenceCount.textContent = String(activeVisitors.length);
  presenceList.replaceChildren();

  if (activeVisitors.length === 0) {
    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = 'No active website sessions.';
    presenceList.append(message);
    return;
  }

  for (const [visitorId, record] of activeVisitors) {
    const card = document.createElement('section');
    card.className = 'session';

    const heading = document.createElement('h3');
    heading.textContent = 'Visitor ' + visitorId.slice(0, 8);

    const page = document.createElement('p');
    page.textContent = record.page || 'Browsing website';

    const details = document.createElement('p');
    details.className = 'muted';

    const secondsAgo = Math.max(
      0,
      Math.floor((now - record.lastSeenAt) / 1000)
    );

    details.textContent =
      'Active · Last seen ' + secondsAgo + ' seconds ago';

    card.append(heading, page, details);
    presenceList.append(card);
  }
}

onAuthStateChanged(auth, user => {
  if (presenceUnsubscribe) {
    presenceUnsubscribe();
    presenceUnsubscribe = null;
  }

  presenceRecords = {};
  presenceCount.textContent = '0';
  presenceList.replaceChildren();

  const authorized = user?.uid === PRESENTER_UID;
  presencePanel.hidden = !authorized;

  if (!authorized) return;

  presenceStatus.textContent =
    'Connecting to live website sessions...';

  presenceUnsubscribe = onValue(
    ref(database, 'sitePresence'),
    snapshot => {
      presenceRecords = snapshot.val() || {};
      renderWebsitePresence();

      presenceStatus.textContent =
        'Live website session tracking connected.';
    },
    error => {
      presenceRecords = {};
      renderWebsitePresence();

      presenceStatus.textContent =
        'Unable to read website sessions. Check Firebase rules.';
      console.error('Presence read error:', error);
    }
  );
});

// Refresh the displayed activity times every 30 seconds.
setInterval(renderWebsitePresence, 30000);

/* Active invitation management */

const activeInvitationCount =
  document.getElementById('active-invitation-count');

const activeInvitationList =
  document.getElementById('active-invitation-list');

const activeInvitationStatus =
  document.getElementById('active-invitation-status');

const refreshInvitations =
  document.getElementById('refresh-invitations');

function displayActiveInvitations(invitations) {
  const now = Date.now();

  const active = invitations.filter(item =>
    Number.isFinite(Date.parse(item.expiresAt)) &&
    Date.parse(item.expiresAt) > now
  );

  activeInvitationCount.textContent = String(active.length);
  activeInvitationList.replaceChildren();

  if (!active.length) {
    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = 'No active invitation links.';
    activeInvitationList.append(message);
    return;
  }

  for (const invitation of active) {
    const card = document.createElement('section');
    card.className = 'session';

    const heading = document.createElement('h3');
    heading.textContent =
      'Invitation ' + String(invitation.id).slice(0, 8);

    const expiry = document.createElement('p');
    expiry.className = 'muted';
    expiry.textContent =
      'Expires: ' +
      new Date(invitation.expiresAt).toLocaleString();

    const link = document.createElement('p');
    link.style.overflowWrap = 'anywhere';

    if (invitation.url) {
      link.textContent = invitation.url;
    } else {
      link.textContent =
        'Original link unavailable (created before link history).';
    }

    
    const controls = document.createElement('div');
    controls.style.cssText =
      'display:flex;gap:10px;flex-wrap:wrap;margin-top:10px';

    // Copy this invitation's link.
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.textContent = 'Copy Link';
    copyButton.disabled = !invitation.url;

    copyButton.addEventListener('click', async () => {
      if (!invitation.url) return;

      try {
        await navigator.clipboard.writeText(invitation.url);

        activeInvitationStatus.textContent =
          'Invitation link copied.';
      } catch {
        activeInvitationStatus.textContent =
          'Could not copy invitation link.';
      }
    });

    // Revoke this individual invitation.
    const revokeButton = document.createElement('button');
    revokeButton.type = 'button';
    revokeButton.textContent = 'Revoke Link';

    revokeButton.addEventListener('click', async () => {
      if (!window.confirm('Revoke this invitation?')) {
        return;
      }

      const user = auth.currentUser;

      if (!user || user.uid !== PRESENTER_UID) {
        activeInvitationStatus.textContent =
          'Presenter sign-in required.';
        return;
      }

      revokeButton.disabled = true;

      activeInvitationStatus.textContent =
        'Revoking invitation...';

      try {
        const idToken = await user.getIdToken();

        const response = await fetch(
          '/api/admin/invitations/revoke',
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${idToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              id: invitation.id
            }),
            cache: 'no-store'
          }
        );

        if (!response.ok) {
          throw new Error(
            `Request failed (${response.status})`
          );
        }

        const result = await response.json();

        if (result.revoked !== true) {
          throw new Error('Revocation not confirmed');
        }

        // Clear the generated-link display if it matches.
        if (
          invitation.url &&
          inviteUrl.value === invitation.url
        ) {
          inviteUrl.value = '';
          inviteExpiry.textContent = '';
          inviteResult.hidden = true;
          copyInvite.disabled = true;
          revokeInvite.disabled = true;
        }

        await loadActiveInvitations();

        activeInvitationStatus.textContent =
          'Invitation revoked successfully.';
      } catch (error) {
        activeInvitationStatus.textContent =
          'Could not revoke invitation: ' + error.message;

        revokeButton.disabled = false;
      }
    });

    controls.append(copyButton, revokeButton);
    card.append(heading, expiry, link, controls);

    activeInvitationList.append(card);
  }
}

async function loadActiveInvitations() {
  const user = auth.currentUser;

  if (!user || user.uid !== PRESENTER_UID) {
    return;
  }

  refreshInvitations.disabled = true;
  activeInvitationStatus.textContent =
    'Loading active invitations...';

  try {
    const idToken = await user.getIdToken();

    const response = await fetch('/api/admin/invitations', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${idToken}`
      },
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }

    const data = await response.json();

    if (!Array.isArray(data.invitations)) {
      throw new Error('Invalid invitation list response');
    }

    // Do not display private data after the presenter signs out.
    if (auth.currentUser?.uid !== PRESENTER_UID) {
      return;
    }

    displayActiveInvitations(data.invitations);

    activeInvitationStatus.textContent =
      'Invitation list updated successfully.';
  } catch (error) {
    activeInvitationStatus.textContent =
      'Could not load invitations: ' + error.message;
  } finally {
    refreshInvitations.disabled =
      auth.currentUser?.uid !== PRESENTER_UID;
  }
}

refreshInvitations.addEventListener(
  'click',
  loadActiveInvitations
);

onAuthStateChanged(auth, user => {
  const authorized = user?.uid === PRESENTER_UID;

  refreshInvitations.disabled = !authorized;

  if (!authorized) {
    activeInvitationCount.textContent = '0';
    activeInvitationList.replaceChildren();
    activeInvitationStatus.textContent =
      'Sign in as presenter to load invitations.';
    return;
  }

  void loadActiveInvitations();
});
