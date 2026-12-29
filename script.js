
const SUPABASE_URL = "https://vjijknvdgrkdrwcspdsj.supabase.co";
const SUPABASE_KEY = "sb_publishable_OzBRyraa_HP7qflDvdmzPw_lR6PWFIV";

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let currentProfile = null;
let activeFriend = null;
let realtimeChannel = null;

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

async function signUp() {
  const username = $("username").value.trim();
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!username || !email || !password) {
    return showMessage("auth-message", "Vul alle velden in.", true);
  }

  if (username.length < 3) {
    return showMessage("auth-message", "Je gebruikersnaam moet minstens 3 tekens hebben.", true);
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
    showMessage("auth-message", "Account aangemaakt!");
  } else {
    showMessage("auth-message", "Account aangemaakt! Je kunt nu inloggen.");
  }
}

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

async function signOut() {
  if (realtimeChannel) {
    await db.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }

  await db.auth.signOut();
  currentUser = null;
  currentProfile = null;
  activeFriend = null;
  showAuth();
}

async function loadProfile() {
  const { data, error } = await db
    .from("profiles")
    .select("*")
    .eq("id", currentUser.id)
    .single();

  if (error) {
    console.error(error);
    showMessage("auth-message", "Je profiel kon niet worden geladen.", true);
    return;
  }

  currentProfile = data;
  $("my-username").textContent = data.username;
}

async function searchUsers() {
  const query = $("search-user").value.trim();
  const results = $("search-results");
  results.replaceChildren();

  if (!currentUser) {
    results.textContent = "Log eerst in om gebruikers te zoeken.";
    return;
  }

  if (query.length < 2) {
    if (query.length === 1) {
      results.textContent = "Typ minstens 2 tekens.";
    }
    return;
  }

  results.textContent = "Zoeken...";

  const { data, error } = await db
    .from("profiles")
    .select("id, username")
    .ilike("username", `%${query}%`)
    .neq("id", currentUser.id)
    .order("username", { ascending: true })
    .limit(10);

  if (error) {
    console.error("WASTAMA CHAT zoekfout:", error);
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
    const name = safeElement("span", "", profile.username);
    const button = safeElement("button", "small", "Toevoegen");

    button.addEventListener("click", () => sendFriendRequest(profile.id));

    item.append(name, button);
    results.append(item);
  }
}

async function sendFriendRequest(userId) {
  const { data: existing, error: searchError } = await db
    .from("friendships")
    .select("id, status")
    .or(
      `and(requester_id.eq.${currentUser.id},addressee_id.eq.${userId}),and(requester_id.eq.${userId},addressee_id.eq.${currentUser.id})`
    );

  if (searchError) {
    alert("Kon de vriendschap niet controleren: " + searchError.message);
    console.error(searchError);
    return;
  }

  if (existing && existing.length) {
    alert("Er bestaat al een vriendschapsverzoek of jullie zijn al vrienden.");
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

async function loadRequests() {
  const list = $("requests-list");
  list.replaceChildren();

  const { data, error } = await db
    .from("friendships")
    .select("id, requester_id")
    .eq("addressee_id", currentUser.id)
    .eq("status", "pending");

  if (error) {
    console.error(error);
    list.textContent = "Verzoeken laden is niet gelukt: " + error.message;
    return;
  }

  if (!data.length) {
    list.textContent = "Geen nieuwe verzoeken.";
    return;
  }

  for (const request of data) {
    const { data: profile } = await db
      .from("profiles")
      .select("username")
      .eq("id", request.requester_id)
      .single();

    const item = safeElement("div", "user-item");
    item.append(safeElement("span", "", profile?.username || "Onbekende gebruiker"));

    const accept = safeElement("button", "small", "Accepteren");
    accept.addEventListener("click", () => handleRequest(request.id, "accept"));

    const reject = safeElement("button", "small secondary", "Weigeren");
    reject.addEventListener("click", () => handleRequest(request.id, "reject"));

    item.append(accept, reject);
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

async function loadFriends() {
  const list = $("friends-list");
  list.replaceChildren();

  const { data, error } = await db
    .from("friendships")
    .select("requester_id, addressee_id")
    .eq("status", "accepted")
    .or(`requester_id.eq.${currentUser.id},addressee_id.eq.${currentUser.id}`);

  if (error) {
    console.error(error);
    list.textContent = "Vrienden laden is niet gelukt: " + error.message;
    return;
  }

  if (!data.length) {
    list.textContent = "Je hebt nog geen vrienden toegevoegd.";
    return;
  }

  for (const friendship of data) {
    const friendId = friendship.requester_id === currentUser.id
      ? friendship.addressee_id
      : friendship.requester_id;

    const { data: profile } = await db
      .from("profiles")
      .select("id, username")
      .eq("id", friendId)
      .single();

    if (!profile) continue;

    const button = safeElement("button", "friend-item", profile.username);
    button.addEventListener("click", () => openConversation(profile));
    list.append(button);
  }
}

async function openConversation(friend) {
  activeFriend = friend;

  $("conversation-title").replaceChildren(
    safeElement("h2", "", friend.username),
    safeElement("p", "", "Jullie privégesprek")
  );

  $("message-form").hidden = false;
  await loadMessages();
}

async function loadMessages() {
  if (!activeFriend) return;

  const messages = $("messages");
  messages.replaceChildren();

  const first = `and(sender_id.eq.${currentUser.id},receiver_id.eq.${activeFriend.id})`;
  const second = `and(sender_id.eq.${activeFriend.id},receiver_id.eq.${currentUser.id})`;

  const { data, error } = await db
    .from("messages")
    .select("*")
    .or(`${first},${second}`)
    .order("created_at", { ascending: true });

  if (error) {
    console.error(error);
    messages.textContent = "Berichten laden is niet gelukt: " + error.message;
    return;
  }

  for (const message of data) {
    displayMessage(message);
  }

  messages.scrollTop = messages.scrollHeight;
}

function displayMessage(message) {
  const container = $("messages");

  const ownMessage = message.sender_id === currentUser.id;
  const bubble = safeElement(
    "div",
    ownMessage ? "message-bubble own" : "message-bubble"
  );

  bubble.append(safeElement("div", "", message.content));

  const time = new Date(message.created_at).toLocaleTimeString("nl-BE", {
    hour: "2-digit",
    minute: "2-digit"
  });

  bubble.append(safeElement("div", "message-time", time));
  container.append(bubble);
  container.scrollTop = container.scrollHeight;
}

async function sendMessage(event) {
  event.preventDefault();

  if (!activeFriend) return;

  const input = $("message-input");
  const content = input.value.trim();

  if (!content) return;

  const { error } = await db.from("messages").insert({
    sender_id: currentUser.id,
    receiver_id: activeFriend.id,
    content
  });

  if (error) {
    alert("Bericht versturen is niet gelukt: " + error.message);
    return;
  }

  input.value = "";
  await loadMessages();
}

function startRealtime() {
  if (realtimeChannel) {
    db.removeChannel(realtimeChannel);
  }

  realtimeChannel = db
    .channel("wastama-chat-messages")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages"
      },
      (payload) => {
        const message = payload.new;

        if (
          activeFriend &&
          (
            (message.sender_id === currentUser.id && message.receiver_id === activeFriend.id) ||
            (message.sender_id === activeFriend.id && message.receiver_id === currentUser.id)
          )
        ) {
          loadMessages();
        }
      }
    )
    .subscribe();
}

async function startApp() {
  const { data, error } = await db.auth.getUser();

  if (error || !data.user) {
    showAuth();
    return;
  }

  currentUser = data.user;
  showChat();

  await loadProfile();
  await loadRequests();
  await loadFriends();

  startRealtime();
}

$("signup-btn").addEventListener("click", signUp);
$("login-btn").addEventListener("click", signIn);
$("logout-btn").addEventListener("click", signOut);
$("search-user").addEventListener("input", searchUsers);
$("message-form").addEventListener("submit", sendMessage);

db.auth.onAuthStateChange((event, session) => {
  if (session?.user) {
    currentUser = session.user;
    setTimeout(() => startApp(), 0);
  } else {
    currentUser = null;
    showAuth();
  }
});

startApp();
