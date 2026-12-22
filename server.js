require("dotenv").config();
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const path = require("path");
const db = require("./database");

const emailTransporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    secret: process.env.SESSION_SECRET || "connectme-development-secret-change-this",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 24 * 60 * 60 * 1000
    }
}));

app.use(express.static(path.join(__dirname, "public")));

// Authentication middleware
function auth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({ error: "Please login first" });
    }
    next();
}

// Register
app.post("/api/register", async (req, res) => {
    try {
        const { username, email, password } = req.body;

        if (!username || !email || !password) {
            return res.status(400).json({ error: "All fields are required" });
        }

        if (password.length < 8) {
            return res.status(400).json({ error: "Password must be at least 8 characters" });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        db.run(
            "INSERT INTO users (username, email, password) VALUES (?, ?, ?)",
            [username.trim(), email.trim().toLowerCase(), hashedPassword],
            function (err) {
                if (err) {
                    return res.status(400).json({ error: "Username or email already exists" });
                }

                req.session.userId = this.lastID;
                res.json({ message: "Registration successful", userId: this.lastID });
            }
        );
    } catch (err) {
        res.status(500).json({ error: "Registration failed" });
    }
});

// Login
app.post("/api/login", (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
    }

    db.get(
        "SELECT * FROM users WHERE email = ?",
        [email.trim().toLowerCase()],
        async (err, user) => {
            if (err || !user) {
                return res.status(401).json({ error: "Invalid email or password" });
            }

            const valid = await bcrypt.compare(password, user.password);

            if (!valid) {
                return res.status(401).json({ error: "Invalid email or password" });
            }

            req.session.regenerate((sessionErr) => {
                if (sessionErr) {
                    return res.status(500).json({ error: "Login failed" });
                }

                req.session.userId = user.id;
                res.json({ message: "Login successful" });
            });
        }
    );
});

// Current user
app.get("/api/me", auth, (req, res) => {
    db.get(
        "SELECT id, username, email, bio FROM users WHERE id = ?",
        [req.session.userId],
        (err, user) => {
            if (err || !user) return res.status(404).json({ error: "User not found" });
            res.json(user);
        }
    );
});

// Edit profile
app.put("/api/profile", auth, (req, res) => {
    const bio = String(req.body.bio || "").slice(0, 300);

    db.run(
        "UPDATE users SET bio = ? WHERE id = ?",
        [bio, req.session.userId],
        function (err) {
            if (err) return res.status(500).json({ error: "Profile update failed" });
            res.json({ message: "Profile updated" });
        }
    );
});

// Search users

app.get("/api/users", auth, (req, res) => {
    const search = `%${String(req.query.search || "").slice(0, 50)}%`;

    db.all(
        `SELECT u.id, u.username, u.bio,
        EXISTS(
            SELECT 1 FROM followers f
            WHERE f.follower_id = ?
            AND f.following_id = u.id
        ) AS following
        FROM users u
        WHERE u.username LIKE ? AND u.id != ?
        ORDER BY u.username LIMIT 50`,
        [req.session.userId, search, req.session.userId],
        (err, users) => {
            if (err) {
                return res.status(500).json({ error: "Could not load users" });
            }
            res.json(users);
        }
    );
});

// View profile
app.get("/api/profile/:id", auth, (req, res) => {
    const userId = Number(req.params.id);

    db.get(
        `SELECT u.id, u.username, u.bio,
        (SELECT COUNT(*) FROM posts WHERE user_id = u.id) AS posts,
        (SELECT COUNT(*) FROM followers WHERE following_id = u.id) AS followers,
        (SELECT COUNT(*) FROM followers WHERE follower_id = u.id) AS following,
        EXISTS(SELECT 1 FROM followers WHERE follower_id = ? AND following_id = u.id) AS isFollowing
        FROM users u WHERE u.id = ?`,
        [req.session.userId, userId],
        (err, user) => {
            if (err || !user) return res.status(404).json({ error: "User not found" });
            res.json(user);
        }
    );
});

// Create post
app.post("/api/posts", auth, (req, res) => {
    const content = String(req.body.content || "").trim();

    if (!content || content.length > 2000) {
        return res.status(400).json({ error: "Post must contain 1-2000 characters" });
    }

    db.run(
        "INSERT INTO posts (user_id, content) VALUES (?, ?)",
        [req.session.userId, content],
        function (err) {
            if (err) return res.status(500).json({ error: "Post creation failed" });
            res.json({ message: "Post created", postId: this.lastID });
        }
    );
});

// Get feed
app.get("/api/posts", auth, (req, res) => {
    db.all(
        `SELECT p.id, p.content, p.created_at, p.user_id,
        u.username,
        (SELECT COUNT(*) FROM likes WHERE post_id = p.id) AS likes,
        EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = ?) AS liked
        FROM posts p JOIN users u ON p.user_id = u.id
        ORDER BY p.created_at DESC`,
        [req.session.userId],
        (err, posts) => {
            if (err) return res.status(500).json({ error: "Could not load posts" });
            res.json(posts);
        }
    );
});

// Delete own post
app.delete("/api/posts/:id", auth, (req, res) => {
    db.run(
        "DELETE FROM posts WHERE id = ? AND user_id = ?",
        [Number(req.params.id), req.session.userId],
        function (err) {
            if (err) return res.status(500).json({ error: "Delete failed" });
            if (!this.changes) return res.status(404).json({ error: "Post not found" });
            db.run("DELETE FROM likes WHERE post_id = ?", [Number(req.params.id)]);
            db.run("DELETE FROM comments WHERE post_id = ?", [Number(req.params.id)]);
            res.json({ message: "Post deleted" });
        }
    );
});

// Like / Unlike
app.post("/api/posts/:id/like", auth, (req, res) => {
    const postId = Number(req.params.id);

    db.get("SELECT id FROM posts WHERE id = ?", [postId], (err, post) => {
        if (err || !post) return res.status(404).json({ error: "Post not found" });

        db.get(
            "SELECT id FROM likes WHERE user_id = ? AND post_id = ?",
            [req.session.userId, postId],
            (err, like) => {
                if (err) return res.status(500).json({ error: "Like failed" });

                if (like) {
                    db.run("DELETE FROM likes WHERE id = ?", [like.id], () => {
                        res.json({ liked: false });
                    });
                } else {
                    db.run(
                        "INSERT INTO likes (user_id, post_id) VALUES (?, ?)",
                        [req.session.userId, postId],
                        (err) => {
                            if (err) return res.status(500).json({ error: "Like failed" });
                            res.json({ liked: true });
                        }
                    );
                }
            }
        );
    });
});

// Add comment
app.post("/api/posts/:id/comments", auth, (req, res) => {
    const content = String(req.body.content || "").trim();
    const postId = Number(req.params.id);

    if (!content || content.length > 1000) {
        return res.status(400).json({ error: "Comment must contain 1-1000 characters" });
    }

    db.run(
        "INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)",
        [postId, req.session.userId, content],
        function (err) {
            if (err) return res.status(500).json({ error: "Comment failed" });
            res.json({ message: "Comment added", commentId: this.lastID });
        }
    );
});

// Get comments
app.get("/api/posts/:id/comments", auth, (req, res) => {
    db.all(
        `SELECT c.id, c.content, c.created_at, u.username
         FROM comments c JOIN users u ON c.user_id = u.id
         WHERE c.post_id = ? ORDER BY c.created_at ASC`,
        [Number(req.params.id)],
        (err, comments) => {
            if (err) return res.status(500).json({ error: "Could not load comments" });
            res.json(comments);
        }
    );
});

// Follow / Unfollow

app.post("/api/users/:id/follow", auth, (req, res) => {
    const targetId = Number(req.params.id);
    const currentId = req.session.userId;

    if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: "Invalid user ID" });
    }

    if (targetId === currentId) {
        return res.status(400).json({ error: "You cannot follow yourself" });
    }

    db.get(
        "SELECT id FROM users WHERE id = ?",
        [targetId],
        (err, user) => {
            if (err) {
                return res.status(500).json({ error: "Database error" });
            }

            if (!user) {
                return res.status(404).json({ error: "User not found" });
            }

            db.get(
                "SELECT id FROM followers WHERE follower_id = ? AND following_id = ?",
                [currentId, targetId],
                (err, relation) => {
                    if (err) {
                        return res.status(500).json({ error: "Follow check failed" });
                    }

                    if (relation) {
                        db.run(
                            "DELETE FROM followers WHERE id = ?",
                            [relation.id],
                            function (err) {
                                if (err) {
                                    return res.status(500).json({ error: "Unfollow failed" });
                                }
                                res.json({ following: false });
                            }
                        );
                    } else {
                        db.run(
                            "INSERT INTO followers (follower_id, following_id) VALUES (?, ?)",
                            [currentId, targetId],
                            function (err) {
                                if (err) {
                                    return res.status(500).json({ error: "Follow failed" });
                                }
                                res.json({ following: true });
                            }
                        );
                    }
                }
            );
        }
    );
});
// Send direct message
app.post("/api/messages/:userId", auth, (req, res) => {
    const receiverId = Number(req.params.userId);
    const message = String(req.body.message || "").trim();

    if (!message || message.length > 2000 || receiverId === req.session.userId) {
        return res.status(400).json({ error: "Invalid message" });
    }

    db.get("SELECT id FROM users WHERE id = ?", [receiverId], (err, user) => {
        if (err || !user) return res.status(404).json({ error: "User not found" });

        db.run(
            "INSERT INTO messages (sender_id, receiver_id, message) VALUES (?, ?, ?)",
            [req.session.userId, receiverId, message],
            function (err) {
                if (err) return res.status(500).json({ error: "Message sending failed" });
                res.json({ message: "Message sent", messageId: this.lastID });
            }
        );
    });
});

// Get conversation
app.get("/api/messages/:userId", auth, (req, res) => {
    const otherId = Number(req.params.userId);
    const currentId = req.session.userId;

    db.all(
        `SELECT m.id, m.sender_id, m.receiver_id, m.message, m.is_read, m.created_at,
        u.username AS sender_name
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE (m.sender_id = ? AND m.receiver_id = ?)
        OR (m.sender_id = ? AND m.receiver_id = ?)
        ORDER BY m.created_at ASC`,
        [currentId, otherId, otherId, currentId],
        (err, messages) => {
            if (err) return res.status(500).json({ error: "Could not load messages" });

            db.run(
                "UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ?",
                [otherId, currentId]
            );

            res.json(messages);
        }
    );
});

// Chat list
app.get("/api/chats", auth, (req, res) => {
    const currentId = req.session.userId;

    db.all(
        `SELECT u.id, u.username,
        (SELECT message FROM messages
         WHERE (sender_id = u.id AND receiver_id = ?)
         OR (sender_id = ? AND receiver_id = u.id)
         ORDER BY id DESC LIMIT 1) AS last_message,
        (SELECT COUNT(*) FROM messages
         WHERE sender_id = u.id AND receiver_id = ? AND is_read = 0) AS unread
        FROM users u
        WHERE EXISTS (
            SELECT 1 FROM messages
            WHERE (sender_id = u.id AND receiver_id = ?)
            OR (sender_id = ? AND receiver_id = u.id)
        )
        ORDER BY u.username`,
        [currentId, currentId, currentId, currentId, currentId],
        (err, chats) => {
            if (err) return res.status(500).json({ error: "Could not load chats" });
            res.json(chats);
        }
    );
});

// Logout
app.post("/api/logout", (req, res) => {
    req.session.destroy(() => {
        res.clearCookie("connect.sid");
        res.json({ message: "Logged out successfully" });
    });
});

// Health check
app.get("/api/health", (req, res) => {
    res.json({ status: "ConnectMe server running" });
});

// FORGOT PASSWORD - SEND OTP
app.post("/api/forgot-password", async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!email) {
        return res.status(400).json({
            message: "Please enter your email."
        });
    }

    db.get(
        "SELECT id FROM users WHERE email = ?",
        [email],
        async (err, user) => {
            if (err) {
                return res.status(500).json({
                    message: "Something went wrong."
                });
            }

            // Same response whether account exists or not
            if (!user) {
                return res.json({
                    message: "If this email is registered, an OTP will be sent."
                });
            }

            const otp = String(crypto.randomInt(100000, 1000000));

            const otpHash = crypto
                .createHmac("sha256", process.env.RESET_TOKEN_SECRET)
                .update(otp)
                .digest("hex");

            const expiresAt = Date.now() + 10 * 60 * 1000;

            db.run(
                "DELETE FROM password_resets WHERE user_id = ?",
                [user.id],
                function (deleteErr) {
                    if (deleteErr) {
                        return res.status(500).json({
                            message: "Could not process request."
                        });
                    }

                    db.run(
                        `INSERT INTO password_resets
                        (user_id, otp_hash, expires_at, attempts)
                        VALUES (?, ?, ?, 0)`,
                        [user.id, otpHash, expiresAt],
                        async function (insertErr) {
                            if (insertErr) {
                                return res.status(500).json({
                                    message: "Could not process request."
                                });
                            }

                            try {
                                await emailTransporter.sendMail({
                                    from: process.env.EMAIL_USER,
                                    to: email,
                                    subject: "ConnectMe Password Reset OTP",
                                    text: `Your ConnectMe password reset OTP is ${otp}. It expires in 10 minutes. Do not share this code with anyone.`
                                });

                                return res.json({
                                    message: "If this email is registered, an OTP will be sent."
                                });
                            } catch (mailErr) {
                                console.error("Email sending failed:", mailErr.message);

                                db.run(
                                    "DELETE FROM password_resets WHERE user_id = ?",
                                    [user.id]
                                );

                                return res.status(500).json({
                                    message: "Email could not be sent. Please try again later."
                                });
                            }
                        }
                    );
                }
            );
        }
    );
});


// RESET PASSWORD - VERIFY OTP
app.post("/api/reset-password", (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const otp = String(req.body.otp || "").trim();
    const newPassword = String(req.body.newPassword || "");

    if (!email || !/^\d{6}$/.test(otp) || newPassword.length < 8) {
        return res.status(400).json({
            message: "Enter a valid OTP and a password of at least 8 characters."
        });
    }

    db.get(
        `SELECT pr.id, pr.user_id, pr.otp_hash,
                pr.expires_at, pr.attempts
         FROM password_resets pr
         JOIN users u ON u.id = pr.user_id
         WHERE u.email = ?`,
        [email],
        (err, reset) => {
            if (err || !reset) {
                return res.status(400).json({
                    message: "Invalid or expired OTP."
                });
            }

            if (Date.now() > reset.expires_at || reset.attempts >= 5) {
                db.run(
                    "DELETE FROM password_resets WHERE id = ?",
                    [reset.id]
                );

                return res.status(400).json({
                    message: "Invalid or expired OTP."
                });
            }

            const enteredHash = crypto
                .createHmac("sha256", process.env.RESET_TOKEN_SECRET)
                .update(otp)
                .digest("hex");

            const savedBuffer = Buffer.from(reset.otp_hash, "hex");
            const enteredBuffer = Buffer.from(enteredHash, "hex");

            if (
                savedBuffer.length !== enteredBuffer.length ||
                !crypto.timingSafeEqual(savedBuffer, enteredBuffer)
            ) {
                db.run(
                    "UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?",
                    [reset.id]
                );

                return res.status(400).json({
                    message: "Invalid or expired OTP."
                });
            }

            bcrypt.hash(newPassword, 12, (hashErr, hashedPassword) => {
                if (hashErr) {
                    return res.status(500).json({
                        message: "Could not update password."
                    });
                }

                db.run(
                    "UPDATE users SET password = ? WHERE id = ?",
                    [hashedPassword, reset.user_id],
                    function (updateErr) {
                        if (updateErr) {
                            return res.status(500).json({
                                message: "Could not update password."
                            });
                        }

                        db.run(
                            "DELETE FROM password_resets WHERE id = ?",
                            [reset.id]
                        );

                        return res.json({
                            message: "Password reset successful. Please login."
                        });
                    }
                );
            });
        }
    );
});
// Start server
app.listen(PORT, () => {
    console.log(`ConnectMe server running at http://localhost:${PORT}`);
});
