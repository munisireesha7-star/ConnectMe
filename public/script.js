
let currentUser = null;
let activeChatUserId = null;

const API = "/api";

async function apiRequest(url, options = {}) {
    const response = await fetch(API + url, {
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        },
        ...options
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || data.message || "Something went wrong");
    }

    return data;
}

function showMessage(elementId, message) {
    const element = document.getElementById(elementId);
    if (element) element.textContent = message;
}

function toggleAuth(type) {
    document.getElementById("loginForm").hidden = type !== "login";
    document.getElementById("registerForm").hidden = type !== "register";
    showMessage("authMessage", "");
}

function showSection(section) {
    if (!currentUser) return;

    document.querySelectorAll(".content-section").forEach(item => {
        item.hidden = true;
    });

    const selected = document.getElementById(section + "Section");
    if (selected) selected.hidden = false;

    if (section === "home") loadPosts();
    if (section === "explore") loadUsers();
    if (section === "profile") loadProfile();
    if (section === "messages") loadChats();
}

async function register() {
    const name = document.getElementById("registerName").value.trim();
    const username = document.getElementById("registerUsername").value.trim();
    const email = document.getElementById("registerEmail").value.trim();
    const password = document.getElementById("registerPassword").value;

    if (!name || !username || !email || !password) {
        showMessage("authMessage", "Please fill in all fields.");
        return;
    }

    try {
        await apiRequest("/register", {
            method: "POST",
            body: JSON.stringify({ name, username, email, password })
        });

        await checkLogin();
        showMessage("authMessage", "Account created successfully!");
    } catch (error) {
        showMessage("authMessage", error.message);
    }
}


function showForgotPassword() {
    document.getElementById("loginForm").hidden = true;
    document.getElementById("registerForm").hidden = true;
    document.getElementById("forgotPasswordForm").hidden = false;
    showMessage("authMessage", "");
}

function showLogin() {
    document.getElementById("forgotPasswordForm").hidden = true;
    document.getElementById("registerForm").hidden = true;
    document.getElementById("loginForm").hidden = false;
    showMessage("authMessage", "");
}

async function sendResetOTP() {
    const email = document.getElementById("resetEmail").value.trim();

    if (!email) {
        showMessage("authMessage", "Please enter your email.");
        return;
    }

    try {
        const result = await apiRequest("/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email })
        });

        showMessage("authMessage", result.message);
    } catch (error) {
        showMessage("authMessage", error.message);
    }
}

async function resetPassword() {
    const email = document.getElementById("resetEmail").value.trim();
    const otp = document.getElementById("resetOTP").value.trim();
    const newPassword = document.getElementById("newPassword").value;

    if (!email || !otp || !newPassword) {
        showMessage("authMessage", "Please fill in all fields.");
        return;
    }

    if (newPassword.length < 8) {
        showMessage("authMessage", "Password must be at least 8 characters.");
        return;
    }

    try {
        const result = await apiRequest("/reset-password", {
            method: "POST",
            body: JSON.stringify({ email, otp, newPassword })
        });

        showMessage("authMessage", result.message || "Password reset successful.");
        document.getElementById("resetOTP").value = "";
        document.getElementById("newPassword").value = "";
        showLogin();
    } catch (error) {
        showMessage("authMessage", error.message);
    }
}
async function login() {
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;

    if (!email || !password) {
        showMessage("authMessage", "Enter your email and password.");
        return;
    }

    try {
        await apiRequest("/login", {
            method: "POST",
            body: JSON.stringify({ email, password })
        });

        await checkLogin();
    } catch (error) {
        showMessage("authMessage", error.message);
    }
}

async function checkLogin() {
    try {
        currentUser = await apiRequest("/me");

        document.getElementById("authSection").hidden = true;
        document.getElementById("appSection").hidden = false;
        document.getElementById("logoutBtn").hidden = false;

        showSection("home");
    } catch (error) {
        currentUser = null;
        document.getElementById("authSection").hidden = false;
        document.getElementById("appSection").hidden = true;
        document.getElementById("logoutBtn").hidden = true;
    }
}

async function logout() {
    try {
        await apiRequest("/logout", { method: "POST" });
    } catch (error) {
        console.error(error);
    }

    currentUser = null;
    activeChatUserId = null;
    document.getElementById("authSection").hidden = false;
    document.getElementById("appSection").hidden = true;
    document.getElementById("logoutBtn").hidden = true;
    toggleAuth("login");
}

async function createPost() {
    const content = document.getElementById("postContent").value.trim();

    if (!content) {
        alert("Please write something before sharing.");
        return;
    }

    try {
        await apiRequest("/posts", {
            method: "POST",
            body: JSON.stringify({ content })
        });

        document.getElementById("postContent").value = "";
        await loadPosts();
    } catch (error) {
        alert(error.message);
    }
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

async function loadPosts() {
    const feed = document.getElementById("feed");
    feed.replaceChildren();

    try {
        const data = await apiRequest("/posts");
        const posts = Array.isArray(data) ? data : data.posts || [];

        if (posts.length === 0) {
            feed.append(createElement("p", "", "No posts yet. Be the first to share!"));
            return;
        }

        for (const post of posts) {
            const card = createElement("div", "post-card");
            const author = createElement("h3", "", "@" + post.username);
            const content = createElement("p", "", post.content);
            const date = createElement("small", "", post.created_at || "");

            const actions = createElement("div", "post-actions");
            const likeButton = createElement(
                "button",
                "",
                (post.liked ? "Unlike" : "Like") + " (" + (post.likes || 0) + ")"
            );

            likeButton.onclick = () => toggleLike(post.id);

            actions.append(likeButton);
            card.append(author, content, date, actions);

            const commentArea = createElement("div", "comment-box");
            const commentInput = createElement("input");
            commentInput.placeholder = "Write a comment...";

            const commentButton = createElement("button", "", "Comment");
            commentButton.onclick = async () => {
                const text = commentInput.value.trim();
                if (!text) return;

                try {
                    await apiRequest("/posts/" + post.id + "/comments", {
                        method: "POST",
                        body: JSON.stringify({ content: text })
                    });
                    commentInput.value = "";
                    await loadComments(post.id, commentArea);
                } catch (error) {
                    alert(error.message);
                }
            };

            const commentsList = createElement("div");
            commentArea.append(commentInput, commentButton, commentsList);
            card.append(commentArea);
            feed.append(card);

            await loadComments(post.id, commentsList);
        }
    } catch (error) {
        feed.textContent = "Could not load posts: " + error.message;
    }
}

async function loadComments(postId, container) {
    container.replaceChildren();

    try {
        const data = await apiRequest("/posts/" + postId + "/comments");
        const comments = Array.isArray(data) ? data : data.comments || [];

        comments.forEach(comment => {
            const line = createElement(
                "p",
                "",
                "@" + (comment.username || "User") + ": " + comment.content
            );
            container.append(line);
        });
    } catch (error) {
        console.error("Comments could not be loaded:", error);
    }
}

async function toggleLike(postId) {
    try {
        await apiRequest("/posts/" + postId + "/like", {
            method: "POST"
        });
        await loadPosts();
    } catch (error) {
        alert(error.message);
    }
}


async function loadUsers() {
    const list = document.getElementById("usersList");
    list.replaceChildren();

    try {
        const data = await apiRequest("/users");
        const users = Array.isArray(data) ? data : data.users || [];

        users.filter(user => user.id !== currentUser.id).forEach(user => {
            const card = createElement("div", "user-card");

            const details = createElement(
                "div",
                "",
                "@" + user.username + (user.bio ? " — " + user.bio : "")
            );

            const followButton = createElement(
                "button",
                "",
                user.following ? "Unfollow" : "Follow"
            );

            followButton.onclick = async () => {
                try {
                    await apiRequest("/users/" + user.id + "/follow", {
                        method: "POST"
                    });
                    await loadUsers();
                } catch (error) {
                    alert(error.message);
                }
            };

            const messageButton = createElement("button", "", "Message");

            messageButton.onclick = async () => {
                showSection("messages");
                await openChat(user.id, user.username);
            };

            card.append(details, followButton, messageButton);
            list.append(card);
        });

    } catch (error) {
        list.textContent = "Could not load users: " + error.message;
    }
}
   
async function loadProfile() {
    try {
        const user = await apiRequest("/me");

        document.getElementById("profileName").textContent = user.username;
        document.getElementById("profileUsername").textContent = "@" + user.username;
        document.getElementById("profileBio").textContent = user.bio || "No bio added yet.";
        document.getElementById("bioInput").value = user.bio || "";

        const data = await apiRequest("/posts");
        const posts = Array.isArray(data) ? data : data.posts || [];
        const myPosts = document.getElementById("myPosts");
        myPosts.replaceChildren();

        const ownPosts = posts.filter(post => post.user_id === user.id);

        if (ownPosts.length === 0) {
            myPosts.append(createElement("p", "", "You have not shared any posts yet."));
        }

        ownPosts.forEach(post => {
            const card = createElement("div", "post-card");
            card.append(createElement("p", "", post.content));
            card.append(createElement("small", "", post.created_at || ""));
            myPosts.append(card);
        });
    } catch (error) {
        showMessage("profileMessage", error.message);
    }
}

async function updateProfile() {
    const bio = document.getElementById("bioInput").value.trim();

    try {
        await apiRequest("/profile", {
            method: "PUT",
            body: JSON.stringify({ bio })
        });

        showMessage("profileMessage", "Profile updated successfully!");
        await loadProfile();
    } catch (error) {
        showMessage("profileMessage", error.message);
    }
}

async function loadChats() {
    const list = document.getElementById("chatsList");
    list.replaceChildren();

    try {
        const data = await apiRequest("/chats");
        const chats = Array.isArray(data) ? data : data.chats || [];

        if (chats.length === 0) {
            list.append(createElement("p", "", "No conversations yet."));
        }

        chats.forEach(chat => {
            const item = createElement(
                "div",
                "chat-user",
                "@" + chat.username +
                (chat.unread ? " (" + chat.unread + " new)" : "")
            );

            item.onclick = () => openChat(chat.id, chat.username);
            list.append(item);
        });
    } catch (error) {
        list.textContent = "Could not load chats: " + error.message;
    }
}

async function openChat(userId, username) {
    activeChatUserId = userId;
    document.getElementById("chatTitle").textContent = "Chat with @" + username;
    document.getElementById("messageText").disabled = false;
    document.getElementById("sendMessageBtn").disabled = false;
    await loadMessages();
}

async function loadMessages() {
    if (!activeChatUserId) return;

    const container = document.getElementById("chatMessages");
    container.replaceChildren();

    try {
        const data = await apiRequest("/messages/" + activeChatUserId);
        const messages = Array.isArray(data) ? data : data.messages || [];

        messages.forEach(message => {
            const mine = message.sender_id === currentUser.id;
            const bubble = createElement(
                "div",
                mine ? "message mine" : "message",
                (mine ? "You: " : "@" + (message.sender_name || "User") + ": ") +
                message.message
            );
            container.append(bubble);
        });

        container.scrollTop = container.scrollHeight;
    } catch (error) {
        container.textContent = "Could not load messages: " + error.message;
    }
}

async function sendMessage() {
    const input = document.getElementById("messageText");
    const message = input.value.trim();

    if (!message || !activeChatUserId) return;

    try {
        await apiRequest("/messages/" + activeChatUserId, {
            method: "POST",
            body: JSON.stringify({ message })
        });

        input.value = "";
        await loadMessages();
        await loadChats();
    } catch (error) {
        alert(error.message);
    }
}

document.addEventListener("DOMContentLoaded", checkLogin);
