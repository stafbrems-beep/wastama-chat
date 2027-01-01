
const SUPABASE_URL = "https://vjijknvdgrkdrwcspdsj.supabase.co";
const SUPABASE_KEY = "sb_publishable_OzBRyraa_HP7qflDvdmzPw_lR6PWFIV";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let currentProfile = null;
let activeChat = null;
let realtimeChannel = null;
let friendProfiles = [];
let profileCache = {};
let appStartPromise = null;
let appStartedUserId = null;
let messageLoadVersion = 0;
let renderedMessageIds = new Set();
let renderedMessagesChatKey = null;
let lastRenderedMessageDate = "";
let pendingAttachment = null;

const $ = id => document.getElementById(id);
const FILE_BUCKET = "chat-files";
const MAX_FILE_SIZE = 20 * 1024 * 1024;

function showMessage(id, message, error = false) {
  const el = $(id);
  if (!el) return;
  el.textContent = message;
  el.style.color = error ? "#ff7777" : "#8ddba8";
}

function safeElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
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
    const img = document.createElement("img");
    img.src = profile.avatar_url;
    img.alt = "Profielfoto";
    img.onerror = () => {
      avatar.replaceChildren();
      avatar.textContent = (profile?.username || "?")[0].toUpperCase();
    };
    avatar.append(img);
  } else {
    avatar.textContent = (profile?.username || "?")[0].toUpperCase();
  }
  return avatar;
}

function updateMyAvatar() {
  const old = $("my-avatar");
  if (!old) return;
  const avatar = avatarElement(currentProfile, "avatar avatar-large");
  avatar.id = "my-avatar";
  old.replaceWith(avatar);
}

async function getProfile(userId) {
  if (profileCache[userId]) return profileCache[userId];

  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .eq("id", userId)
    .single();

  if (error) {
    console.error(error);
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

  showMessage("auth-message", "Account wordt aangemaakt...");
  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: { data: { username } }
  });

  if (error) return showMessage("auth-message", error.message, true);
  if (!data.session) {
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
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) return showMessage("auth-message", error.message, true);
}

/* INSTELLINGENMENU SLUITEN */

function closeSettingsMenu() {
  const menu = $("settings-menu");
  const button = $("settings-button");
  if (menu) menu.hidden = true;
  if (button) button.setAttribute("aria-expanded", "false");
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
  appStartedUserId = null;
  appStartPromise = null;
  messageLoadVersion++;
  renderedMessageIds = new Set();
  renderedMessagesChatKey = null;
  lastRenderedMessageDate = "";
  pendingAttachment = null;

  $("messages").replaceChildren();
  closeSettingsMenu();
  if ($("profile-modal")) $("profile-modal").hidden = true;
  if ($("private-modal")) $("private-modal").hidden = true;
  showAuth();
}

/* ACCOUNT VERWIJDEREN */

async function deleteOwnAccount() {
  const confirmed = confirm(
    "Weet je zeker dat je je WASTAMA CHAT-account definitief wilt verwijderen? Dit kan niet ongedaan worden gemaakt."
  );
  if (!confirmed) return;

  const confirmationText = prompt("Typ VERWIJDER om definitief door te gaan:");
  if (confirmationText !== "VERWIJDER") {
    alert("Account verwijderen is geannuleerd.");
    return;
  }

  const button = $("delete-account-btn");
  button.disabled = true;
  button.textContent = "Bezig met verwijderen...";

  try {
    if (realtimeChannel) {
      await db.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }

    const { error } = await db.functions.invoke("delete-account", {
      method: "POST"
    });
    if (error) throw error;

    await db.auth.signOut({ scope: "local" });
    currentUser = null;
    currentProfile = null;
    activeChat = null;
    profileCache = {};
    appStartedUserId = null;
    appStartPromise = null;
    messageLoadVersion++;
    renderedMessageIds = new Set();
    renderedMessagesChatKey = null;
    lastRenderedMessageDate = "";
    pendingAttachment = null;

    $("messages").replaceChildren();
    closeSettingsMenu();
    $("profile-modal").hidden = true;
    showAuth();
    showMessage("auth-message", "Je WASTAMA CHAT-account is verwijderd!");
  } catch (error) {
    console.error("Account verwijderen is niet gelukt:", error);
    alert("Account verwijderen is niet gelukt: " + (error.message || "Onbekende fout."));
    button.disabled = false;
    button.textContent = "Account verwijderen";
  }
}

/* PROFIEL LADEN */

async function loadProfile() {
  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .eq("id", currentUser.id)
    .single();

  if (error) {
    showMessage("auth-message", "Profiel laden is niet gelukt: " + error.message, true);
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
  closeSettingsMenu();

  $("edit-username").value = currentProfile.username;
  $("avatar-file").value = "";
  $("profile-message").textContent = "";

  const old = $("profile-preview");
  const preview = avatarElement(currentProfile, "avatar avatar-preview");
  preview.id = "profile-preview";
  old.replaceWith(preview);
  $("profile-modal").hidden = false;
}

function closeProfileEditor() {
  closeSettingsMenu();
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
      return showMessage("profile-message", "Je foto mag maximaal 5 MB zijn.", true);
    }

    const extension = file.type === "image/png" ? "png" :
      file.type === "image/webp" ? "webp" : "jpg";
    const path = `${currentUser.id}/${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await db.storage
      .from("avatars")
      .upload(path, file, {
        contentType: file.type,
        cacheControl: "3600"
      });

    if (uploadError) {
      return showMessage("profile-message", "Foto uploaden is niet gelukt: " + uploadError.message, true);
    }

    const { data: publicData } = db.storage.from("avatars").getPublicUrl(path);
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

/* PROFIELFOTO VOORBEELD */

$("avatar-file").addEventListener("change", () => {
  const file = $("avatar-file").files[0];
  if (!file) return;

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    showMessage("profile-message", "Kies een JPG-, PNG- of WEBP-foto.", true);
    return;
  }

  const preview = $("profile-preview");
  preview.replaceChildren();
  const img = document.createElement("img");
  img.src = URL.createObjectURL(file);
  img.alt = "Nieuwe profielfoto";
  preview.append(img);
});

/* GEBRUIKERS ZOEKEN */

async function searchUsers() {
  const query = $("search-user").value.trim();
  const results = $("search-results");
  results.replaceChildren();

  if (!currentUser || query.length < 2) {
    if (query.length === 1) results.textContent = "Typ minstens 2 tekens.";
    return;
  }

  results.textContent = "Zoeken...";
  const { data, error } = await db
    .from("profiles")
    .select("id, username, avatar_url")
    .ilike("username", `%${query}%`)
    .neq("id", currentUser.id)
    .order("username")
    .limit(10);

  if (error) {
    results.textContent = "Zoeken is niet gelukt: " + error.message;
    return;
  }
  if (!data.length) {
    results.textContent = "Geen gebruikers gevonden.";
    return;
  }

  const { data: friendships, error: friendshipError } = await db
    .from("friendships")
    .select("id, requester_id, addressee_id, status")
    .or(`requester_id.eq.${currentUser.id},addressee_id.eq.${currentUser.id}`);

  if (friendshipError) {
    results.textContent = "Vriendschappen laden is niet gelukt: " + friendshipError.message;
    return;
  }

  results.replaceChildren();

  for (const profile of data) {
    const item = safeElement("div", "user-item");
    const info = safeElement("div", "person-info");
    info.style.display = "flex";
    info.style.flexDirection = "row";
    info.style.alignItems = "center";
    info.style.gap = "12px";
    info.append(avatarElement(profile), safeElement("span", "", profile.username));

    const friendship = friendships.find(f =>
      (f.requester_id === currentUser.id && f.addressee_id === profile.id) ||
      (f.requester_id === profile.id && f.addressee_id === currentUser.id)
    );

    if (friendship?.status === "accepted") {
      item.style.cursor = "pointer";
      item.append(info);
      item.addEventListener("click", () => openPrivateChat(profile));
    } else if (friendship?.status === "pending") {
      const isMine = friendship.requester_id === currentUser.id;
      const button = safeElement("button", "small", isMine ? "Verzoek verstuurd" : "Verzoek ontvangen");
      button.disabled = true;
      item.append(info, button);
    } else if (friendship) {
      const button = safeElement("button", "small", "Verzoek afgewezen");
      button.disabled = true;
      item.append(info, button);
    } else {
      const button = safeElement("button", "small", "Toevoegen");
      button.addEventListener("click", () => sendFriendRequest(profile.id));
      item.append(info, button);
    }
    results.append(item);
  }
}

/* VRIENDSCHAPSAANVRAAG */

async function sendFriendRequest(userId) {
  const { data: existing, error: searchError } = await db
    .from("friendships")
    .select("id, status")
    .or(`and(requester_id.eq.${currentUser.id},addressee_id.eq.${userId}),and(requester_id.eq.${userId},addressee_id.eq.${currentUser.id})`);

  if (searchError) {
    alert("Kon de vriendschap niet controleren: " + searchError.message);
    return;
  }
  if (existing?.length) {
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
  await searchUsers();
}

/* VERZOEKEN LADEN: VRIENDEN EN GROEPEN */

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

  for (const request of data || []) {
    const profile = await getProfile(request.requester_id);
    if (!profile) continue;

    const item = safeElement("div", "user-item");
    const info = safeElement("div", "person-info");
    info.style.display = "flex";
    info.style.flexDirection = "row";
    info.style.alignItems = "center";
    info.style.gap = "12px";
    info.append(avatarElement(profile), safeElement("span", "", profile.username));

    const accept = safeElement("button", "small", "Accepteren");
    accept.addEventListener("click", () => handleRequest(request.id, "accept"));
    const reject = safeElement("button", "small secondary", "Weigeren");
    reject.addEventListener("click", () => handleRequest(request.id, "reject"));
    item.append(info, accept, reject);
    list.append(item);
  }

  const { data: invitations, error: invitationError } = await db
    .from("group_invitations")
    .select("id, conversation_id, inviter_id, group_name, group_avatar_url, created_at")
    .eq("invitee_id", currentUser.id)
    .eq("status", "pending")
    .order("created_at", { ascending: false });

  if (invitationError) {
    console.error("Groepsuitnodigingen laden:", invitationError);
    if (!data?.length) list.textContent = "Groepsuitnodigingen laden is niet gelukt: " + invitationError.message;
    return;
  }

  for (const invitation of invitations || []) {
    const inviter = await getProfile(invitation.inviter_id);
    const item = safeElement("div", "user-item");
    const info = safeElement("div", "person-info");
    info.style.display = "flex";
    info.style.flexDirection = "row";
    info.style.alignItems = "center";
    info.style.gap = "12px";

    const avatar = groupAvatarElement({
      name: invitation.group_name,
      group_avatar_url: invitation.group_avatar_url
    });
    const description = safeElement("div", "", `${inviter?.username || "Iemand"} nodigt je uit voor ${invitation.group_name || "een groep"}`);
    info.append(avatar, description);

    const accept = safeElement("button", "small", "Accepteren");
    accept.addEventListener("click", () => handleGroupInvitation(invitation.id, "accept"));
    const reject = safeElement("button", "small secondary", "Weigeren");
    reject.addEventListener("click", () => handleGroupInvitation(invitation.id, "reject"));
    item.append(info, accept, reject);
    list.append(item);
  }

  if (!(data || []).length && !(invitations || []).length) {
    list.textContent = "Geen nieuwe verzoeken of groepsuitnodigingen.";
  }
}

async function handleRequest(requestId, action) {
  const fn = action === "accept" ? "accept_friend_request" : "reject_friend_request";
  const { error } = await db.rpc(fn, { request_id: requestId });

  if (error) {
    alert("Dat is niet gelukt: " + error.message);
    return;
  }

  await loadRequests();
  await loadFriends();
  if ($("search-user").value.trim().length >= 2) await searchUsers();
}

async function handleGroupInvitation(invitationId, action) {
  const functionName = action === "accept" ? "accept_group_invitation" : "reject_group_invitation";
  const { error } = await db.rpc(functionName, { p_invitation_id: invitationId });

  if (error) {
    alert("Groepsuitnodiging verwerken is niet gelukt: " + error.message);
    return;
  }

  await loadRequests();
  await loadGroups();
  if (action === "accept") alert("Je hebt de groepsuitnodiging aanvaard!");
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

  const addedFriendIds = new Set();
  for (const friendship of data) {
    const friendId = friendship.requester_id === currentUser.id
      ? friendship.addressee_id : friendship.requester_id;
    if (addedFriendIds.has(friendId)) continue;
    addedFriendIds.add(friendId);

    const profile = await getProfile(friendId);
    if (!profile) continue;
    friendProfiles.push(profile);

    const button = safeElement("button", "friend-item");
    const info = safeElement("div", "person-info");
    info.style.display = "flex";
    info.style.flexDirection = "row";
    info.style.alignItems = "center";
    info.style.justifyContent = "flex-start";
    info.style.gap = "12px";
    info.append(avatarElement(profile), safeElement("span", "", profile.username));

    button.style.display = "flex";
    button.style.flexDirection = "row";
    button.style.alignItems = "center";
    button.style.justifyContent = "flex-start";
    button.style.gap = "12px";
    button.append(info);
    button.addEventListener("click", () => openPrivateChat(profile));
    list.append(button);

    const label = safeElement("label", "group-check");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = profile.id;
    checkbox.className = "group-friend-checkbox";
    label.append(checkbox, document.createTextNode(profile.username));
    options.append(label);
  }
}

/* PRIVÉCHAT EN PERSOONLIJKE BIJNAAM */

async function getFriendNickname(friendId) {
  const { data, error } = await db
    .from("friend_nicknames")
    .select("nickname")
    .eq("user_id", currentUser.id)
    .eq("friend_id", friendId)
    .maybeSingle();

  if (error) {
    console.error("Bijnaam ophalen:", error);
    return "";
  }
  return data?.nickname || "";
}

function renderPrivateChatHeader() {
  if (!activeChat || activeChat.type !== "private") return;

  const friend = activeChat.friend;
  const title = $("conversation-title");
  const header = safeElement("button", "private-chat-header");
  header.type = "button";
  header.style.display = "flex";
  header.style.flexDirection = "row";
  header.style.flexWrap = "nowrap";
  header.style.alignItems = "center";
  header.style.justifyContent = "flex-start";
  header.style.gap = "12px";
  header.style.background = "transparent";
  header.style.backgroundColor = "transparent";
  header.style.border = "none";
  header.style.boxShadow = "none";
  header.style.outline = "none";
  header.style.color = "inherit";
  header.style.padding = "0";
  header.style.margin = "0";
  header.style.font = "inherit";
  header.style.textAlign = "left";
  header.style.cursor = "pointer";
  header.style.width = "auto";

  const friendAvatar = avatarElement(friend);
  friendAvatar.style.display = "inline-flex";
  friendAvatar.style.width = "48px";
  friendAvatar.style.height = "48px";
  friendAvatar.style.flex = "0 0 48px";

  const friendInfo = safeElement("div", "private-chat-info");
  friendInfo.style.display = "flex";
  friendInfo.style.flexDirection = "column";
  friendInfo.style.alignItems = "flex-start";
  friendInfo.style.justifyContent = "center";
  friendInfo.append(
    safeElement("h2", "", friend.nickname || friend.username),
    safeElement("p", "", "Privégesprek")
  );

  header.append(friendAvatar, friendInfo);
  header.addEventListener("click", openPrivateSettings);
  title.replaceChildren(header);
}

async function openPrivateChat(friend) {
  clearPendingAttachment();
  const nickname = await getFriendNickname(friend.id);
  activeChat = {
    type: "private",
    id: friend.id,
    friend: { ...friend, nickname }
  };

  renderPrivateChatHeader();
  $("message-form").hidden = false;
  $("message-input").focus();
  closePlusMenu();
  await loadMessages();
}

async function openPrivateSettings() {
  if (!activeChat || activeChat.type !== "private") return;

  const friend = activeChat.friend;
  $("private-edit-message").textContent = "";
  $("friend-nickname").value = friend.nickname || "";
  $("private-friend-name").textContent = friend.username;

  const old = $("private-profile-preview");
  const preview = avatarElement(friend, "avatar avatar-preview");
  preview.id = "private-profile-preview";
  old.replaceWith(preview);

  $("private-modal").hidden = false;
}

function closePrivateSettings() {
  if ($("private-modal")) $("private-modal").hidden = true;
}

async function saveFriendNickname(event) {
  event.preventDefault();
  if (!activeChat || activeChat.type !== "private") return;

  const nickname = $("friend-nickname").value.trim();
  if (nickname.length > 30) {
    return showMessage("private-edit-message", "Een bijnaam mag maximaal 30 tekens hebben.", true);
  }

  if (!nickname) {
    const { error } = await db
      .from("friend_nicknames")
      .delete()
      .eq("user_id", currentUser.id)
      .eq("friend_id", activeChat.id);

    if (error) {
      return showMessage("private-edit-message", "Bijnaam verwijderen is niet gelukt: " + error.message, true);
    }
  } else {
    const { error } = await db
      .from("friend_nicknames")
      .upsert({
        user_id: currentUser.id,
        friend_id: activeChat.id,
        nickname,
        updated_at: new Date().toISOString()
      }, { onConflict: "user_id,friend_id" });

    if (error) {
      return showMessage("private-edit-message", "Bijnaam opslaan is niet gelukt: " + error.message, true);
    }
  }

  activeChat.friend.nickname = nickname;
  renderPrivateChatHeader();
  showMessage("private-edit-message", "Bijnaam opgeslagen!");
  closePrivateSettings();
}

async function removeCurrentFriend() {
  if (!activeChat || activeChat.type !== "private") return;

  const friendName = activeChat.friend.username;
  if (!confirm(`Weet je zeker dat je ${friendName} als vriend wilt verwijderen? Jullie verdwijnen allebei uit elkaars vriendenlijst.`)) {
    return;
  }

  const friendId = activeChat.id;
  const { error } = await db.rpc("remove_friend", {
    p_friend_id: friendId
  });

  if (error) {
    alert("Vriend verwijderen is niet gelukt: " + error.message);
    return;
  }

  closePrivateSettings();
  clearPendingAttachment();
  activeChat = null;
  messageLoadVersion++;
  $("conversation-title").replaceChildren();
  $("message-form").hidden = true;
  $("messages").replaceChildren();

  await loadFriends();
  await loadRequests();
  if ($("search-user").value.trim().length >= 2) await searchUsers();
  alert("De vriend is verwijderd uit jullie vriendenlijsten.");
}

/* GROEPSFOTO WEERGEVEN */

function groupAvatarElement(group, className = "avatar") {
  const avatar = safeElement("div", className);
  avatar.style.width = "42px";
  avatar.style.height = "42px";
  avatar.style.minWidth = "42px";
  avatar.style.flex = "0 0 42px";
  avatar.style.borderRadius = "50%";
  avatar.style.overflow = "hidden";
  avatar.style.display = "flex";
  avatar.style.alignItems = "center";
  avatar.style.justifyContent = "center";

  if (group?.group_avatar_url) {
    const img = document.createElement("img");
    img.src = group.group_avatar_url;
    img.alt = "Groepsfoto";
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "cover";
    img.style.borderRadius = "50%";
    img.onerror = () => {
      avatar.replaceChildren();
      avatar.textContent = (group?.name || "G")[0].toUpperCase();
    };
    avatar.append(img);
  } else {
    avatar.textContent = (group?.name || "G")[0].toUpperCase();
  }
  return avatar;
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

  const ids = [...new Set(memberships.map(item => item.conversation_id))];
  const { data: groups, error: groupError } = await db
    .from("conversations")
    .select("id, name, is_group, group_avatar_url, created_by")
    .in("id", ids)
    .eq("is_group", true);

  if (groupError) {
    list.textContent = "Groepen laden is niet gelukt: " + groupError.message;
    return;
  }

  for (const group of groups || []) {
    const button = safeElement("button", "group-item");
    button.style.display = "flex";
    button.style.flexDirection = "row";
    button.style.alignItems = "center";
    button.style.justifyContent = "flex-start";
    button.style.gap = "12px";

    const avatar = groupAvatarElement(group);
    const name = safeElement("span", "", group.name || "Groepschat");
    name.style.textAlign = "left";
    button.append(avatar, name);
    button.addEventListener("click", () => openGroupChat(group));
    list.append(button);
  }

  if (!groups?.length) list.textContent = "Je zit nog niet in groepen.";
}

/* GROEP MAKEN: VRIENDEN KRIJGEN EEN UITNODIGING */

async function createGroup(event) {
  event.preventDefault();
  const name = $("group-name").value.trim();
  const selected = Array.from(
    document.querySelectorAll(".group-friend-checkbox:checked")
  ).map(input => input.value);

  if (!name) return showMessage("group-message", "Geef je groep een naam.", true);
  if (!selected.length) return showMessage("group-message", "Kies minstens één vriend.", true);

  showMessage("group-message", "Groep wordt aangemaakt...");
  const { data: authData, error: authError } = await db.auth.getUser();

  if (authError || !authData.user) {
    return showMessage("group-message", "Je bent niet correct ingelogd. Log opnieuw in.", true);
  }
  currentUser = authData.user;

  const { data: group, error } = await db.rpc("create_group", { p_name: name });
  if (error) {
    console.error("Groep aanmaken:", error);
    return showMessage("group-message", "Groep maken is niet gelukt: " + error.message, true);
  }
  if (!group || !group.id) {
    return showMessage("group-message", "Supabase gaf geen geldig groepsresultaat terug.", true);
  }

  const { error: memberError } = await db
    .from("conversation_members")
    .insert({
      conversation_id: group.id,
      user_id: authData.user.id
    });

  if (memberError) {
    console.error("Groepsmaker toevoegen:", memberError);
    return showMessage("group-message", "De groep is aangemaakt, maar jij toevoegen is niet gelukt: " + memberError.message, true);
  }

  const invitationErrors = [];
  for (const userId of selected) {
    const { error: inviteError } = await db.rpc("send_group_invitation", {
      p_group_id: group.id,
      p_user_id: userId
    });
    if (inviteError) {
      console.error("Groepsuitnodiging:", inviteError);
      invitationErrors.push(inviteError.message);
    }
  }

  $("group-name").value = "";
  document.querySelectorAll(".group-friend-checkbox").forEach(box => {
    box.checked = false;
  });
  $("group-form").hidden = true;

  await loadGroups();
  await openGroupChat(group);

  if (invitationErrors.length) {
    alert("De groep is aangemaakt, maar niet alle uitnodigingen konden worden verstuurd:\n" + invitationErrors.join("\n"));
  } else {
    alert("De groep is aangemaakt! Je vrienden krijgen een uitnodiging die ze eerst moeten aanvaarden.");
  }
}

/* GROEPSGESPREK OPENEN */

async function openGroupChat(group) {
  clearPendingAttachment();
  activeChat = { type: "group", id: group.id, group };

  const title = $("conversation-title");
  const header = safeElement("button", "group-chat-header");
  header.type = "button";
  header.style.display = "flex";
  header.style.flexDirection = "row";
  header.style.flexWrap = "nowrap";
  header.style.alignItems = "center";
  header.style.justifyContent = "flex-start";
  header.style.gap = "12px";
  header.style.background = "transparent";
  header.style.backgroundColor = "transparent";
  header.style.border = "none";
  header.style.boxShadow = "none";
  header.style.outline = "none";
  header.style.color = "inherit";
  header.style.padding = "0";
  header.style.margin = "0";
  header.style.font = "inherit";
  header.style.textAlign = "left";
  header.style.cursor = "pointer";
  header.style.width = "auto";

  const avatar = groupAvatarElement(group);
  const info = safeElement("div", "private-chat-info");
  avatar.style.width = "48px";
  avatar.style.height = "48px";
  avatar.style.minWidth = "48px";
  avatar.style.flex = "0 0 48px";

  info.style.display = "flex";
  info.style.flexDirection = "column";
  info.style.alignItems = "flex-start";
  info.style.justifyContent = "center";
  info.append(
    safeElement("h2", "", group.name || "Groepschat"),
    safeElement("p", "", "Groepsgesprek")
  );

  header.append(avatar, info);
  header.addEventListener("click", openGroupEditor);
  title.replaceChildren(header);

  $("message-form").hidden = false;
  $("message-input").focus();
  closePlusMenu();
  await loadMessages();
}

/* GROEP BEWERKEN OPENEN */

function openGroupEditor() {
  if (!activeChat || activeChat.type !== "group") return;
  const group = activeChat.group;

  if (!$("group-modal")) {
    alert("De groepsinstellingen worden nog toegevoegd aan index.html.");
    return;
  }

  $("group-edit-name").value = group.name || "";
  $("group-avatar-file").value = "";
  $("group-edit-message").textContent = "";

  const old = $("group-profile-preview");
  const preview = groupAvatarElement(group, "avatar avatar-preview");
  preview.id = "group-profile-preview";
  old.replaceWith(preview);

  const deleteButton = $("delete-group-btn");
  if (deleteButton) deleteButton.hidden = group.created_by !== currentUser.id;

  closeGroupSettingsMenu();
  $("group-modal").hidden = false;
}

/* GROEPSINSTELLINGENMENU SLUITEN */

function closeGroupSettingsMenu() {
  const menu = $("group-settings-menu");
  const button = $("group-settings-button");
  if (menu) menu.hidden = true;
  if (button) button.setAttribute("aria-expanded", "false");
}

/* GROEP BEWERKEN SLUITEN */

function closeGroupEditor() {
  closeGroupSettingsMenu();
  if ($("group-modal")) $("group-modal").hidden = true;
}

/* GROEPSNAAM EN FOTO OPSLAAN */

async function saveGroupDetails(event) {
  event.preventDefault();
  if (!activeChat || activeChat.type !== "group") return;

  const group = activeChat.group;
  const name = $("group-edit-name").value.trim();
  const file = $("group-avatar-file").files[0];

  if (!name) {
    return showMessage("group-edit-message", "De groepsnaam mag niet leeg zijn.", true);
  }

  let avatarUrl = group.group_avatar_url || null;

  if (file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return showMessage("group-edit-message", "Kies een JPG-, PNG- of WEBP-foto.", true);
    }
    if (file.size > 5 * 1024 * 1024) {
      return showMessage("group-edit-message", "De foto mag maximaal 5 MB zijn.", true);
    }

    const extension = file.type === "image/png" ? "png" :
      file.type === "image/webp" ? "webp" : "jpg";
    const path = `${currentUser.id}/groups/${group.id}/${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await db.storage
      .from("avatars")
      .upload(path, file, {
        contentType: file.type,
        cacheControl: "3600"
      });

    if (uploadError) {
      return showMessage("group-edit-message", "Groepsfoto uploaden is niet gelukt: " + uploadError.message, true);
    }

    const { data: publicData } = db.storage.from("avatars").getPublicUrl(path);
    avatarUrl = publicData.publicUrl;
  }

  showMessage("group-edit-message", "Groep wordt opgeslagen...");
  const { error } = await db.rpc("update_group_details", {
    p_group_id: group.id,
    p_name: name,
    p_avatar_url: avatarUrl
  });

  if (error) {
    return showMessage("group-edit-message", "Opslaan is niet gelukt: " + error.message, true);
  }

  group.name = name;
  group.group_avatar_url = avatarUrl;
  closeGroupEditor();
  await loadGroups();
  await openGroupChat(group);
}

/* GROEPSFOTO VOORBEELD */

if ($("group-avatar-file")) {
  $("group-avatar-file").addEventListener("change", () => {
    const file = $("group-avatar-file").files[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      showMessage("group-edit-message", "Kies een JPG-, PNG- of WEBP-foto.", true);
      return;
    }

    const preview = $("group-profile-preview");
    preview.replaceChildren();

    const img = document.createElement("img");
    img.src = URL.createObjectURL(file);
    img.alt = "Nieuwe groepsfoto";
    img.style.width = "100%";
    img.style.height = "100%";
    img.style.objectFit = "cover";
    img.style.borderRadius = "50%";
    preview.append(img);
  });
}

/* GROEP VERLATEN */

async function leaveCurrentGroup() {
  if (!activeChat || activeChat.type !== "group") return;
  if (!confirm("Weet je zeker dat je deze groep wilt verlaten?")) return;

  const groupId = activeChat.id;
  const { error } = await db.rpc("leave_group", { p_group_id: groupId });

  if (error) {
    alert("Groep verlaten is niet gelukt: " + error.message);
    return;
  }

  closeGroupEditor();
  activeChat = null;
  $("conversation-title").replaceChildren();
  $("message-form").hidden = true;
  $("messages").replaceChildren();
  await loadGroups();
}

/* GROEP VERWIJDEREN */

async function deleteCurrentGroup() {
  if (!activeChat || activeChat.type !== "group") return;

  if (activeChat.group.created_by !== currentUser.id) {
    alert("Alleen de maker kan deze groep verwijderen.");
    return;
  }

  if (!confirm("Weet je zeker dat je deze groep definitief wilt verwijderen? Alle berichten verdwijnen ook.")) {
    return;
  }

  const groupId = activeChat.id;
  const { error } = await db.rpc("delete_group", { p_group_id: groupId });

  if (error) {
    alert("Groep verwijderen is niet gelukt: " + error.message);
    return;
  }

  closeGroupEditor();
  activeChat = null;
  $("conversation-title").replaceChildren();
  $("message-form").hidden = true;
  $("messages").replaceChildren();
  await loadGroups();
}

/* DATUMS */

function getDateKey(dateString) {
  const d = new Date(dateString);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function isToday(dateString) {
  const date = new Date(dateString);
  const today = new Date();
  return date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
}

/* BERICHTEN LADEN */

async function loadMessages() {
  if (!activeChat || !currentUser) return;

  const loadVersion = ++messageLoadVersion;
  const chatType = activeChat.type;
  const chatId = activeChat.id;
  const container = $("messages");

  let query = db.from("messages").select("*").order("created_at", { ascending: true });

  if (chatType === "private") {
    const a = `and(sender_id.eq.${currentUser.id},receiver_id.eq.${chatId},group_id.is.null)`;
    const b = `and(sender_id.eq.${chatId},receiver_id.eq.${currentUser.id},group_id.is.null)`;
    query = query.or(`${a},${b}`);
  } else {
    query = query.eq("group_id", chatId);
  }

  const { data, error } = await query;

  if (loadVersion !== messageLoadVersion || !activeChat ||
      activeChat.type !== chatType || activeChat.id !== chatId) return;

  if (error) {
    container.textContent = "Berichten laden is niet gelukt: " + error.message;
    return;
  }

  container.replaceChildren();
  const messages = data || [];

  if (!messages.length) {
    container.append(safeElement("div", "empty-chat", "Nog geen berichten. Begin het gesprek!"));
  }

  const missingIds = [...new Set(messages.map(message => message.sender_id))]
    .filter(id => !profileCache[id]);

  if (missingIds.length) {
    const { data: profiles } = await db
      .from("profiles")
      .select("id, username, avatar_url")
      .in("id", missingIds);

    for (const profile of profiles || []) {
      profileCache[profile.id] = profile;
    }
  }

  if (loadVersion !== messageLoadVersion || !activeChat ||
      activeChat.type !== chatType || activeChat.id !== chatId) return;

  let previousDate = "";
  for (const message of messages) {
    const dateKey = getDateKey(message.created_at);
    if (dateKey !== previousDate) {
      container.append(safeElement("div", "date-separator"));
      previousDate = dateKey;
    }
    displayMessage(message, profileCache[message.sender_id] || { username: "?" });
  }

  if (messages.length && !isToday(messages[messages.length - 1].created_at)) {
    container.append(safeElement("div", "date-separator"));
  }
  container.scrollTop = container.scrollHeight;
}

/* BESTANDSBERICHT HERKENNEN */

function parseFileMessage(content) {
  if (!content.startsWith("WASTAMA_FILE:")) return null;
  try {
    return JSON.parse(content.slice("WASTAMA_FILE:".length));
  } catch {
    return null;
  }
}

/* BERICHT WEERGEVEN */

function displayMessage(message, senderProfile) {
  const container = $("messages");
  const own = message.sender_id === currentUser.id;
  const row = safeElement("div", own ? "message-row own" : "message-row theirs");
  const avatar = avatarElement(senderProfile || { username: "?" });
  const bubble = safeElement("div", "message-bubble");
  const attachment = parseFileMessage(message.content);

  if (attachment) {
    const link = document.createElement("a");
    link.href = attachment.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = attachment.name;
    link.className = "message-attachment";

    if (attachment.type?.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = attachment.url;
      img.alt = attachment.name;
      link.replaceChildren(img);
    } else if (attachment.type?.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = attachment.url;
      video.controls = true;
      video.preload = "metadata";
      link.replaceChildren(video);
    }
    bubble.append(link);
  } else {
    bubble.textContent = message.content;
  }

  row.append(avatar, bubble);
  container.append(row);
}

/* BIJLAGE KIEZEN EN ANNULEREN */

function clearPendingAttachment() {
  pendingAttachment = null;
  const input = $("attachment-file");
  const name = $("attachment-name");
  if (input) input.value = "";
  if (name) name.replaceChildren();
}

function showPendingAttachment(file) {
  const name = $("attachment-name");
  if (!name) return;

  name.replaceChildren();
  name.append(document.createTextNode("Geselecteerd: " + file.name + " "));

  const cancel = safeElement("button", "small secondary", "Annuleren");
  cancel.type = "button";
  cancel.addEventListener("click", clearPendingAttachment);
  name.append(cancel);
}

/* BERICHT VERSTUREN */

async function sendMessage(event) {
  event.preventDefault();
  if (!activeChat) return;

  const input = $("message-input");
  const content = input.value.trim();
  const file = pendingAttachment;
  if (!content && !file) return;

  const chatAtSend = { ...activeChat };
  const submitButton = $("message-form").querySelector(
    'button[type="submit"], input[type="submit"]'
  );
  if (submitButton) submitButton.disabled = true;

  try {
    if (file) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${currentUser.id}/${crypto.randomUUID()}-${safeName}`;

      const { error: uploadError } = await db.storage
        .from(FILE_BUCKET)
        .upload(path, file, {
          contentType: file.type || "application/octet-stream",
          cacheControl: "3600"
        });
      if (uploadError) throw uploadError;

      const { data: publicData } = db.storage.from(FILE_BUCKET).getPublicUrl(path);
      const attachmentMessage = {
        sender_id: currentUser.id,
        content: "WASTAMA_FILE:" + JSON.stringify({
          name: file.name,
          type: file.type,
          url: publicData.publicUrl
        })
      };

      if (chatAtSend.type === "private") {
        attachmentMessage.receiver_id = chatAtSend.id;
        attachmentMessage.group_id = null;
      } else {
        attachmentMessage.receiver_id = null;
        attachmentMessage.group_id = chatAtSend.id;
      }

      const { error: attachmentError } = await db.from("messages").insert(attachmentMessage);
      if (attachmentError) throw attachmentError;
    }

    if (content) {
      const message = {
        sender_id: currentUser.id,
        content
      };

      if (chatAtSend.type === "private") {
        message.receiver_id = chatAtSend.id;
        message.group_id = null;
      } else {
        message.receiver_id = null;
        message.group_id = chatAtSend.id;
      }

      const { error } = await db.from("messages").insert(message);
      if (error) throw error;
    }

    input.value = "";
    clearPendingAttachment();
    closePlusMenu();
    await loadMessages();
  } catch (error) {
    console.error("Bericht versturen:", error);
    alert("Bericht versturen is niet gelukt: " + (error.message || "Onbekende fout."));
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}

/* BESTAND SELECTEREN - PAS VERSTUREN NA KLIK OP VERSTUREN */

function uploadAttachment(file) {
  if (!activeChat || !file) return;
  if (file.size > MAX_FILE_SIZE) {
    alert("Dit bestand is te groot. Maximum is 20 MB.");
    clearPendingAttachment();
    return;
  }

  const allowed = [
    "image/jpeg", "image/png", "image/webp", "image/gif",
    "video/mp4", "video/webm", "video/quicktime",
    "application/pdf", "text/plain", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ];

  if (!allowed.includes(file.type)) {
    alert("Dit bestandstype wordt niet ondersteund.");
    clearPendingAttachment();
    return;
  }
  pendingAttachment = file;
  showPendingAttachment(file);
}

/* PLUSMENU */

function closePlusMenu() {
  $("plus-menu").hidden = true;
  $("emoji-picker").hidden = true;
}

$("plus-button").addEventListener("click", () => {
  $("plus-menu").hidden = !$("plus-menu").hidden;
  $("emoji-picker").hidden = true;
});

$("choose-file").addEventListener("click", () => {
  $("attachment-file").click();
});

$("attachment-file").addEventListener("change", () => {
  const file = $("attachment-file").files[0];
  if (file) uploadAttachment(file);
});

$("choose-emoji").addEventListener("click", () => {
  $("emoji-picker").hidden = !$("emoji-picker").hidden;
});

document.querySelectorAll("[data-emoji]").forEach(button => {
  button.addEventListener("click", () => {
    const input = $("message-input");
    const emoji = button.dataset.emoji;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
    input.focus();
    input.setSelectionRange(start + emoji.length, start + emoji.length);
    $("emoji-picker").hidden = true;
  });
});

document.addEventListener("click", event => {
  if (!event.target.closest(".plus-area")) closePlusMenu();
});

/* LIVE BERICHTEN */

async function startRealtime() {
  if (realtimeChannel) {
    const oldChannel = realtimeChannel;
    realtimeChannel = null;
    await db.removeChannel(oldChannel);
  }
  if (!currentUser) return;

  realtimeChannel = db
    .channel("wastama-chat-live")
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "messages"
    }, async payload => {
      const message = payload.new;
      if (!activeChat) return;

      if (activeChat.type === "private") {
        const match =
          (message.sender_id === currentUser.id &&
           message.receiver_id === activeChat.id &&
           !message.group_id) ||
          (message.sender_id === activeChat.id &&
           message.receiver_id === currentUser.id &&
           !message.group_id);
        if (match) await loadMessages();
      }

      if (activeChat.type === "group" && message.group_id === activeChat.id) {
        await loadMessages();
      }
    })
    .subscribe();
}

/* WEBSITE STARTEN */

async function startApp() {
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) {
    showAuth();
    return;
  }

  const userId = data.user.id;
  if (appStartedUserId === userId) return;
  if (appStartPromise && currentUser?.id === userId) return appStartPromise;

  currentUser = data.user;
  appStartPromise = (async () => {
    showChat();
    await loadProfile();
    if (currentUser?.id !== userId || !currentProfile) return;

    await loadRequests();
    if (currentUser?.id !== userId) return;

    await loadFriends();
    if (currentUser?.id !== userId) return;

    await loadGroups();
    if (currentUser?.id !== userId) return;

    await startRealtime();
    appStartedUserId = userId;
  })();

  try {
    await appStartPromise;
  } finally {
    appStartPromise = null;
  }
}

/* KNOPPEN */

$("signup-btn").addEventListener("click", signUp);
$("login-btn").addEventListener("click", signIn);
$("logout-btn").addEventListener("click", signOut);
$("delete-account-btn").addEventListener("click", deleteOwnAccount);

$("settings-button").addEventListener("click", event => {
  event.stopPropagation();
  const menu = $("settings-menu");
  menu.hidden = !menu.hidden;
  $("settings-button").setAttribute("aria-expanded", String(!menu.hidden));
});

$("settings-close").addEventListener("click", closeSettingsMenu);

document.addEventListener("click", event => {
  if (!event.target.closest(".settings-wrap")) closeSettingsMenu();
});

$("profile-button").addEventListener("click", openProfileEditor);
$("profile-form").addEventListener("submit", saveProfile);
$("close-profile").addEventListener("click", closeProfileEditor);

$("search-user").addEventListener("input", searchUsers);
$("message-form").addEventListener("submit", sendMessage);

$("show-group-form").addEventListener("click", () => {
  $("group-form").hidden = false;
});

$("cancel-group").addEventListener("click", () => {
  $("group-form").hidden = true;
});

$("group-form").addEventListener("submit", createGroup);

/* PRIVÉCHATINSTELLINGEN KNOPPEN */

if ($("private-edit-form")) {
  $("private-edit-form").addEventListener("submit", saveFriendNickname);
}

if ($("close-private-modal")) {
  $("close-private-modal").addEventListener("click", closePrivateSettings);
}

if ($("remove-friend-btn")) {
  $("remove-friend-btn").addEventListener("click", removeCurrentFriend);
}

/* GROEPSINSTELLINGEN KNOPPEN */

if ($("group-edit-form")) {
  $("group-edit-form").addEventListener("submit", saveGroupDetails);
}

if ($("close-group-modal")) {
  $("close-group-modal").addEventListener("click", closeGroupEditor);
}

if ($("group-settings-button")) {
  $("group-settings-button").addEventListener("click", event => {
    event.stopPropagation();
    const menu = $("group-settings-menu");
    menu.hidden = !menu.hidden;
    $("group-settings-button").setAttribute("aria-expanded", String(!menu.hidden));
  });
}

if ($("group-settings-close")) {
  $("group-settings-close").addEventListener("click", closeGroupSettingsMenu);
}

if ($("delete-group-btn")) {
  $("delete-group-btn").addEventListener("click", deleteCurrentGroup);
}

if ($("leave-group-btn")) {
  $("leave-group-btn").addEventListener("click", leaveCurrentGroup);
}

document.addEventListener("click", event => {
  if (!event.target.closest(".group-settings-wrap")) closeGroupSettingsMenu();
});

/* AUTOMATISCH INGELOGD BLIJVEN */

db.auth.onAuthStateChange((event, session) => {
  if (session?.user && (event === "INITIAL_SESSION" || event === "SIGNED_IN")) {
    setTimeout(() => startApp(), 0);
    return;
  }

  if (event === "SIGNED_OUT" || !session?.user) {
    currentUser = null;
    currentProfile = null;
    activeChat = null;
    profileCache = {};
    appStartedUserId = null;
    appStartPromise = null;
    messageLoadVersion++;
    renderedMessageIds = new Set();
    renderedMessageIds = new Set();
    renderedMessagesChatKey = null;
    lastRenderedMessageDate = "";
    pendingAttachment = null;

    $("messages").replaceChildren();
    if ($("private-modal")) $("private-modal").hidden = true;

    if (realtimeChannel) {
      const oldChannel = realtimeChannel;
      realtimeChannel = null;
      db.removeChannel(oldChannel);
    }
    showAuth();
  }
});

// INITIAL_SESSION start de app bij het openen; geen tweede startApp()-aanroep.
