
const SUPABASE_URL = "https://vjijknvdgrkdrwcspdsj.supabase.co";
const SUPABASE_KEY = "sb_publishable_OzBRyraa_HP7qflDvdmzPw_lR6PWFIV";

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let currentProfile = null;
let activeChat = null;
let realtimeChannel = null;
let friendProfiles = [];
let profileCache = {};

const $ = (id) => document.getElementById(id);

function showMessage(id, message, error = false) {
  const element = $(id);
  if (!element) return;
  element.textContent = message;
  element.style.color = error ? "#ff7777" : "#8ddba8";
}

function safeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function showAuth() {
  $("auth-section").hidden = false;
  $("chat-section").hidden = true;
}

function showChat() {
  $("auth-section").hidden = true;
  $("chat-section").hidden = false;
}

function avatarElement(profile, className = "avatar") {
  const avatar = safeElement("div", className);

  if (profile?.avatar_url) {
    const image = document.createElement("img");
    image.src = profile.avatar_url;
    image.alt = "Profielfoto";

    image.onerror = () => {
      avatar.replaceChildren();
      avatar.textContent = (profile?.username || "?").charAt(0).toUpperCase();
    };

    avatar.append(image);
  } else {
    avatar.textContent = (profile?.username || "?").charAt(0).toUpperCase();
  }

  return avatar;
}

function updateMyAvatar() {
  const oldAvatar = $("my-avatar");
  const newAvatar = avatarElement(currentProfile, "avatar avatar-large");
  newAvatar.id = "my-avatar";
  oldAvatar.replaceWith(newAvatar);
}

async function getProfile(userId) {
  if (profileCache[userId]) return profileCache[userId];

  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .eq("id", userId)
    .single();

  if (error) {
    console.error("Profiel laden:", error);
    return null;
  }

  profileCache[userId] = data;
  return data;
}

/* ACCOUNT MAKEN */

async function signUp() {
  const username = $("username").value.trim();
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!username || !email || !password) {
    return showMessage("auth-message", "Vul alle velden in.", true);
  }

  if (username.length < 3 || username.length > 30) {
    return showMessage("auth-message", "Je gebruikersnaam moet 3 tot 30 tekens hebben.", true);
  }

  if (password.length < 8) {
    return showMessage("auth-message", "Je wachtwoord moet minstens 8 tekens hebben.", true);
  }

  showMessage("auth-message", "Je account wordt aangemaakt...");

  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: {
      data: { username }
    }
  });

  if (error) {
    return showMessage("auth-message", error.message, true);
  }

  if (data.session) {
    await startApp();
  } else {
    showMessage("auth-message", "Account aangemaakt! Controleer je e-mail en log daarna in.");
  }
}

/* INLOGGEN */

async function signIn() {
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    return showMessage("auth-message", "Vul je e-mailadres en wachtwoord in.", true);
  }

  showMessage("auth-message", "Je wordt ingelogd...");

  const { error } = await db.auth.signInWithPassword({
    email,
    password
  });

  if (error) {
    return showMessage("auth-message", error.message, true);
  }

  await startApp();
}

/* UITLOGGEN */

async function signOut() {
  if (realtimeChannel) {
    await db.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  await db.auth.signOut();

  currentUser = null;
  currentProfile = null;
  activeChat = null;
  profileCache = {};

  showAuth();
}

/* PROFIEL LADEN */

async function loadProfile() {
  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .eq("id", currentUser.id)
    .single();

  if (error) {
    console.error(error);
    showMessage("auth-message", "Je profiel kon niet worden geladen: " + error.message, true);
    return;
  }

  currentProfile = data;
  profileCache[currentUser.id] = data;

  $("my-username").textContent = data.username;
  updateMyAvatar();
}

/* PROFIEL BEWERKEN */

function openProfileEditor() {
  if (!currentProfile) return;

  $("edit-username").value = currentProfile.username;
  $("avatar-file").value = "";
  $("profile-message").textContent = "";

  const preview = $("profile-preview");
  const newPreview = avatarElement(currentProfile, "avatar avatar-preview");
  newPreview.id = "profile-preview";
  preview.replaceWith(newPreview);

  $("profile-modal").hidden = false;
}

function closeProfileEditor() {
  $("profile-modal").hidden = true;
}

async function saveProfile(event) {
  event.preventDefault();

  const username = $("edit-username").value.trim();
  const file = $("avatar-file").files[0];

  if (username.length < 3 || username.length > 30) {
    return showMessage("profile-message", "Je gebruikersnaam moet 3 tot 30 tekens hebben.", true);
  }

  const updates = { username };

  if (file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return showMessage("profile-message", "Kies een JPG-, PNG- of WEBP-foto.", true);
    }

    if (file.size > 5 * 1024 * 1024) {
      return showMessage("profile-message", "Je foto mag maximaal 5 MB groot zijn.", true);
    }

    showMessage("profile-message", "Foto wordt geüpload...");

    const extension = file.type === "image/png"
      ? "png"
      : file.type === "image/webp"
        ? "webp"
        : "jpg";

    const filePath = `${currentUser.id}/${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await db.storage
      .from("avatars")
      .upload(filePath, file, {
        cacheControl: "3600",
        contentType: file.type,
        upsert: false
      });

    if (uploadError) {
      return showMessage("profile-message", "Foto uploaden is niet gelukt: " + uploadError.message, true);
    }

    const { data: publicData } = db.storage
      .from("avatars")
      .getPublicUrl(filePath);

    updates.avatar_url = publicData.publicUrl;
  }

  showMessage("profile-message", "Profiel wordt opgeslagen...");

  const { data, error } = await db
    .from("profiles")
    .update(updates)
    .eq("id", currentUser.id)
    .select("id, username, avatar_url")
    .single();

  if (error) {
    return showMessage("profile-message", "Opslaan is niet gelukt: " + error.message, true);
  }

  currentProfile = data;
  profileCache[currentUser.id] = data;
  $("my-username").textContent = data.username;
  updateMyAvatar();

  await loadFriends();
  await loadGroups();

  showMessage("profile-message", "Je profiel is opgeslagen!");
}

/* GEBRUIKERS ZOEKEN */

async function searchUsers() {
  const query = $("search-user").value.trim();
  const results = $("search-results");
  results.replaceChildren();

  if (!currentUser) return;

  if (query.length < 2) {
    if (query.length === 1) {
      results.textContent = "Typ minstens 2 tekens.";
    }
    return;
  }

  results.textContent = "Zoeken...";

  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .ilike("username", `%${query}%`)
    .neq("id", currentUser.id)
    .order("username", { ascending: true })
    .limit(10);

  if (error) {
    console.error(error);
    results.textContent = "Zoeken is niet gelukt: " + error.message;
    return;
  }

  results.replaceChildren();

  if (!data || data.length === 0) {
    results.textContent = "Geen gebruikers gevonden.";
    return;
  }

  for (const profile of data) {
    const item = safeElement("div", "user-item");
    const info = safeElement("div", "person-info");

    info.append(
      avatarElement(profile),
      safeElement("span", "", profile.username)
    );

    const button = safeElement("button", "small", "Toevoegen");
    button.addEventListener("click", () => sendFriendRequest(profile.id));

    item.append(info, button);
    results.append(item);
  }
}

/* VRIENDSCHAPSAANVRAAG */

async function sendFriendRequest(userId) {
  const { data: existing, error: searchError } = await db
    .from("friendships")
    .select("id, status")
    .or(
      `and(requester_id.eq.${currentUser.id},addressee_id.eq.${userId}),and(requester_id.eq.${userId},addressee_id.eq.${currentUser.id})`
    );

  if (searchError) {
    alert("Kon de vriendschap niet controleren: " + searchError.message);
    return;
  }

  if (existing && existing.length) {
    alert("Er bestaat al een verzoek of jullie zijn al vrienden.");
    return;
  }

  const { error } = await db.from("friendships").insert({
    requester_id: currentUser.id,
    addressee_id: userId,
    status: "pending"
  });

  if (error) {
    alert("Verzoek versturen is niet gelukt: " + error.message);
    return;
  }

  alert("Vriendschapsverzoek verstuurd!");
}

/* VERZOEKEN LADEN */

async function loadRequests() {
  const list = $("requests-list");
  list.replaceChildren();

  const { data, error } = await db
    .from("friendships")
    .select("id, requester_id")
    .eq("addressee_id", currentUser.id)
    .eq("status", "pending");

  if (error) {
    list.textContent = "Verzoeken laden is niet gelukt: " + error.message;
    return;
  }

  if (!data.length) {
    list.textContent = "Geen nieuwe verzoeken.";
    return;
  }

  for (const request of data) {
    const profile = await getProfile(request.requester_id);
    if (!profile) continue;

    const item = safeElement("div", "user-item");
    const info = safeElement("div", "person-info");

    info.append(
      avatarElement(profile),
      safeElement("span", "", profile.username)
    );

    const accept = safeElement("button", "small", "Accepteren");
    accept.addEventListener("click", () => handleRequest(request.id, "accept"));

    const reject = safeElement("button", "small secondary", "Weigeren");
    reject.addEventListener("click", () => handleRequest(request.id, "reject"));

    item.append(info, accept, reject);
    list.append(item);
  }
}

async function handleRequest(requestId, action) {
  const functionName = action === "accept"
    ? "accept_friend_request"
    : "reject_friend_request";

  const { error } = await db.rpc(functionName, {
    request_id: requestId
  });

  if (error) {
    alert("Dat is niet gelukt: " + error.message);
    return;
  }

  await loadRequests();
  await loadFriends();
}

/* VRIENDEN LADEN */

async function loadFriends() {
  const list = $("friends-list");
  const options = $("group-friend-options");

  list.replaceChildren();
  options.replaceChildren();
  friendProfiles = [];

  const { data, error } = await db
    .from("friendships")
    .select("requester_id, addressee_id")
    .eq("status", "accepted")
    .or(`requester_id.eq.${currentUser.id},addressee_id.eq.${currentUser.id}`);

  if (error) {
    list.textContent = "Vrienden laden is niet gelukt: " + error.message;
    return;
  }

  if (!data.length) {
    list.textContent = "Je hebt nog geen vrienden toegevoegd.";
    options.textContent = "Voeg eerst vrienden toe.";
    return;
  }

  for (const friendship of data) {
    const friendId = friendship.requester_id === currentUser.id
      ? friendship.addressee_id
      : friendship.requester_id;

    const profile = await getProfile(friendId);
    if (!profile) continue;

    friendProfiles.push(profile);

    const button = safeElement("button", "friend-item");
    const info = safeElement("div", "person-info");

    info.append(
      avatarElement(profile),
      safeElement("span", "", profile.username)
    );

    button.append(info);
    button.addEventListener("click", () => openPrivateChat(profile));
    list.append(button);

    const label = safeElement("label", "group-check");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = profile.id;
    checkbox.className = "group-friend-checkbox";

    label.append(
      checkbox,
      document.createTextNode(profile.username)
    );

    options.append(label);
  }

  if (!friendProfiles.length) {
    list.textContent = "Je hebt nog geen vrienden toegevoegd.";
  }
}

/* PRIVÉCHAT OPENEN */

async function openPrivateChat(friend) {
  activeChat = {
    type: "private",
    id: friend.id,
    friend
  };

  $("conversation-title").replaceChildren(
    safeElement("h2", "", "Chat met " + friend.username),
    safeElement("p", "", "Privégesprek")
  );

  $("message-form").hidden = false;
  await loadMessages();
}

/* GROEPEN LADEN */

async function loadGroups() {
  const list = $("groups-list");
  list.replaceChildren();

  const { data: memberships, error } = await db
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", currentUser.id);

  if (error) {
    list.textContent = "Groepen laden is niet gelukt: " + error.message;
    return;
  }

  if (!memberships.length) {
    list.textContent = "Je zit nog niet in groepen.";
    return;
  }

  const ids = memberships.map(item => item.conversation_id);

  const { data: groups, error: groupError } = await db
    .from("conversations")
    .select("id, name, is_group")
    .in("id", ids)
    .eq("is_group", true);

  if (groupError) {
    list.textContent = "Groepen laden is niet gelukt: " + groupError.message;
    return;
  }

  for (const group of groups || []) {
    const button = safeElement(
      "button",
      "group-item",
      "▣ " + (group.name || "Groepschat")
    );

    button.addEventListener("click", () => openGroupChat(group));
    list.append(button);
  }

  if (!groups?.length) {
    list.textContent = "Je zit nog niet in groepen.";
  }
}

/* GROEP MAKEN */

async function createGroup(event) {
  event.preventDefault();

  const name = $("group-name").value.trim();
  const selected = Array.from(
    document.querySelectorAll(".group-friend-checkbox:checked")
  ).map(input => input.value);

  if (!name) {
    return showMessage("group-message", "Geef je groep een naam.", true);
  }

  if (!selected.length) {
    return showMessage("group-message", "Kies minstens één vriend.", true);
  }

  showMessage("group-message", "Groep wordt aangemaakt...");

  const { data: group, error: groupError } = await db
    .from("conversations")
    .insert({
      name,
      is_group: true,
      created_by: currentUser.id
    })
    .select("id, name, is_group")
    .single();

  if (groupError) {
    return showMessage("group-message", "Groep maken is niet gelukt: " + groupError.message, true);
  }

  const members = [
    { conversation_id: group.id, user_id: currentUser.id },
    ...selected.map(userId => ({
      conversation_id: group.id,
      user_id: userId
    }))
  ];

  const { error: memberError } = await db
    .from("conversation_members")
    .insert(members);

  if (memberError) {
    return showMessage(
      "group-message",
      "De groep is aangemaakt, maar leden toevoegen is niet gelukt: " + memberError.message,
      true
    );
  }

  $("group-name").value = "";
  document.querySelectorAll(".group-friend-checkbox").forEach(box => {
    box.checked = false;
  });

  $("group-form").hidden = true;

  await loadGroups();
  await openGroupChat(group);
}

/* GROEPSCHAT OPENEN */

async function openGroupChat(group) {
  activeChat = {
    type: "group",
    id: group.id,
    group
  };

  $("conversation-title").replaceChildren(
    safeElement("h2", "", group.name || "Groepschat"),
    safeElement("p", "", "Groepsgesprek")
  );

  $("message-form").hidden = false;
  await loadMessages();
}

/* DATUMLABEL */

function getDateLabel(dateString) {
  const date = new Date(dateString);

  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(date, today)) return "Vandaag";
  if (sameDay(date, yesterday)) return "Gisteren";

  return date.toLocaleDateString("nl-BE", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

function getDateKey(dateString) {
  const date = new Date(dateString);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/* BERICHTEN LADEN */

async function loadMessages() {
  if (!activeChat) return;

  const messages = $("messages");
  messages.replaceChildren();

  let query = db
    .from("messages")
    .select("*")
    .order("created_at", { ascending: true });

  if (activeChat.type === "private") {
    const first = `and(sender_id.eq.${currentUser.id},receiver_id.eq.${activeChat.id},group_id.is.null)`;
    const second = `and(sender_id.eq.${activeChat.id},receiver_id.eq.${currentUser.id},group_id.is.null)`;

    query = query.or(`${first},${second}`);
  } else {
    query = query.eq("group_id", activeChat.id);
  }

  const { data, error } = await query;

  if (error) {
    console.error(error);
    messages.textContent = "Berichten laden is niet gelukt: " + error.message;
    return;
  }

  if (!data.length) {
    messages.append(safeElement("div", "empty-chat", "Nog geen berichten. Begin het gesprek!"));
    return;
  }

  const senderIds = [...new Set(data.map(message => message.sender_id))];

  const { data: profiles } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .in("id", senderIds);

  const profileMap = {};

  for (const profile of profiles || []) {
    profileMap[profile.id] = profile;
    profileCache[profile.id] = profile;
  }

  let previousDate = "";

  for (const message of data) {
    const dateKey = getDateKey(message.created_at);

    if (dateKey !== previousDate) {
      messages.append(
        safeElement("div", "date-separator", getDateLabel(message.created_at))
      );
      previousDate = dateKey;
    }

    displayMessage(message, profileMap[message.sender_id]);
  }

  messages.scrollTop = messages.scrollHeight;
}

/* BERICHT TONEN */

function displayMessage(message, senderProfile) {
  const container = $("messages");
  const ownMessage = message.sender_id === currentUser.id;

  const row = safeElement(
    "div",
    ownMessage ? "message-row own" : "message-row theirs"
  );

  const avatar = avatarElement(
    senderProfile || { username: "?" },
    "avatar"
  );

  const bubble = safeElement("div", "message-bubble");
  bubble.textContent = message.content;

  row.append(avatar, bubble);
  container.append(row);
}

/* BERICHT VERSTUREN */

async function sendMessage(event) {
  event.preventDefault();

  if (!activeChat) return;

  const input = $("message-input");
  const content = input.value.trim();

  if (!content) return;

  const newMessage = {
    sender_id: currentUser.id,
    content
  };

  if (activeChat.type === "private") {
    newMessage.receiver_id = activeChat.id;
    newMessage.group_id = null;
  } else {
    newMessage.receiver_id = null;
    newMessage.group_id = activeChat.id;
  }

  const { error } = await db
    .from("messages")
    .insert(newMessage);

  if (error) {
    alert("Bericht versturen is niet gelukt: " + error.message);
    return;
  }

  input.value = "";
  await loadMessages();
}

/* LIVE BERICHTEN */

function startRealtime() {
  if (realtimeChannel) {
    db.removeChannel(realtimeChannel);
  }

  realtimeChannel = db
    .channel("wastama-chat-live")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages"
      },
      async (payload) => {
        const message = payload.new;

        if (!activeChat) return;

        if (activeChat.type === "private") {
          const isOurConversation =
            (message.sender_id === currentUser.id &&
              message.receiver_id === activeChat.id &&
              !message.group_id) ||
            (message.sender_id === activeChat.id &&
              message.receiver_id === currentUser.id &&
              !message.group_id);

          if (isOurConversation) {
            await loadMessages();
          }
        }

        if (
          activeChat.type === "group" &&
          message.group_id === activeChat.id
        ) {
          await loadMessages();
        }
      }
    )
    .subscribe();
}

/* WEBSITE STARTEN */

async function startApp() {
  const { data, error } = await db.auth.getUser();

  if (error || !data.user) {
    showAuth();
    return;
  }

  currentUser = data.user;
  showChat();

  await loadProfile();
  if (!currentProfile) return;

  await loadRequests();
  await loadFriends();
  await loadGroups();

  startRealtime();
}

/* KNOPPEN EN FORMULIEREN */

$("signup-btn").addEventListener("click", signUp);
$("login-btn").addEventListener("click", signIn);
$("logout-btn").addEventListener("click", signOut);

$("search-user").addEventListener("input", searchUsers);
$("message-form").addEventListener("submit", sendMessage);

$("profile-button").addEventListener("click", openProfileEditor);
$("profile-form").addEventListener("submit", saveProfile);
$("close-profile").addEventListener("click", closeProfileEditor);

$("show-group-form").addEventListener("click", () => {
  $("group-form").hidden = false;
});

$("cancel-group").addEventListener("click", () => {
  $("group-form").hidden = true;
});

$("group-form").addEventListener("submit", createGroup);

$("avatar-file").addEventListener("change", () => {
  const file = $("avatar-file").files[0];
  if (!file) return;

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return showMessage("profile-message", "Kies een JPG-, PNG- of WEBP-foto.", true);
  }

  const preview = $("profile-preview");
  preview.replaceChildren();

  const image = document.createElement("img");
  image.src = URL.createObjectURL(file);
  image.alt = "Nieuwe profielfoto";
  preview.append(image);
});

/* AUTOMATISCH INGELOGD BLIJVEN */

db.auth.onAuthStateChange((event, session) => {
  if (session?.user) {
    currentUser = session.user;
    setTimeout(() => startApp(), 0);
  } else {
    currentUser = null;
    currentProfile = null;
    activeChat = null;
    showAuth();
  }
});

startApp();
