(function() {
    // ---------- user authentication & isolated storage ----------
    const STORAGE_USERS = 'studyflow_users';
    const SESSION_USER = 'studyflow_current';

    let currentUser = null;
    let tasks = [];
    let notes = "";
    let streak = 0;
    let charts = {};
    let editingTaskId = null;

    // Timer state management (supports pause)
    let timerState = {}; // { [taskId]: { interval, remainingSeconds, paused } }

    // DOM elements
    const loginContainer = document.getElementById('loginContainer');
    const app = document.getElementById('app');
    const loginFormDiv = document.getElementById('loginForm');
    const registerFormDiv = document.getElementById('registerForm');
    const tabLogin = document.getElementById('tabLoginBtn');
    const tabRegister = document.getElementById('tabRegisterBtn');

    // ---------- helper: hash password with SHA-256 ----------
    async function hashPassword(password) {
        const encoder = new TextEncoder();
        const data = encoder.encode(password);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }

    function getUsers() {
        const stored = localStorage.getItem(STORAGE_USERS);
        return stored ? JSON.parse(stored) : [];
    }

    function saveUsers(users) {
        localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
    }

    function setActiveTab(tab) {
        if (tab === 'login') {
            tabLogin.classList.add('active');
            tabRegister.classList.remove('active');
            loginFormDiv.style.display = 'block';
            registerFormDiv.style.display = 'none';
        } else {
            tabRegister.classList.add('active');
            tabLogin.classList.remove('active');
            loginFormDiv.style.display = 'none';
            registerFormDiv.style.display = 'block';
        }
    }

    tabLogin.addEventListener('click', () => setActiveTab('login'));
    tabRegister.addEventListener('click', () => setActiveTab('register'));

    document.getElementById('registerBtn').addEventListener('click', async () => {
        const username = document.getElementById('regUsername').value.trim();
        const password = document.getElementById('regPassword').value.trim();
        const confirm = document.getElementById('regConfirm').value.trim();

        if (!username || !password) return alert('Username and password required');
        if (password !== confirm) return alert('Passwords do not match');
        if (username.length < 3) return alert('Username must be at least 3 characters');

        const users = getUsers();
        if (users.find(u => u.username === username)) {
            return alert('Username already exists');
        }

        const passwordHash = await hashPassword(password);
        users.push({ username, passwordHash, createdAt: new Date().toISOString() });
        saveUsers(users);

        alert('Account created! You can now log in.');
        setActiveTab('login');
        document.getElementById('regUsername').value = '';
        document.getElementById('regPassword').value = '';
        document.getElementById('regConfirm').value = '';
    });

    document.getElementById('loginBtn').addEventListener('click', async () => {
        const username = document.getElementById('loginUsername').value.trim();
        const password = document.getElementById('loginPassword').value.trim();

        if (!username || !password) return alert('Enter both username and password');

        const users = getUsers();
        const user = users.find(u => u.username === username);
        if (!user) return alert('User not found');

        const hash = await hashPassword(password);
        if (hash !== user.passwordHash) return alert('Incorrect password');

        currentUser = username;
        sessionStorage.setItem(SESSION_USER, username);
        loginContainer.style.display = 'none';
        app.style.display = 'block';
        document.getElementById('currentUsername').innerText = username;

        loadUserData();
        initCharts();
        renderAll();
        requestNotificationPermission();
    });

    document.getElementById('logoutBtn').addEventListener('click', () => {
        // stop all timers
        Object.values(timerState).forEach(t => clearInterval(t.interval));
        timerState = {};
        currentUser = null;
        sessionStorage.removeItem(SESSION_USER);
        app.style.display = 'none';
        loginContainer.style.display = 'block';
        setActiveTab('login');
        document.getElementById('loginUsername').value = '';
        document.getElementById('loginPassword').value = '';
    });

    async function tryAutoLogin() {
        const storedUser = sessionStorage.getItem(SESSION_USER);
        if (!storedUser) return false;

        const users = getUsers();
        const userExists = users.find(u => u.username === storedUser);
        if (!userExists) {
            sessionStorage.removeItem(SESSION_USER);
            return false;
        }

        currentUser = storedUser;
        loginContainer.style.display = 'none';
        app.style.display = 'block';
        document.getElementById('currentUsername').innerText = storedUser;
        loadUserData();
        initCharts();
        renderAll();
        requestNotificationPermission();
        return true;
    }

    function getUserStorageKey() {
        if (!currentUser) return null;
        return `studyflow_user_${currentUser}`;
    }

    function loadUserData() {
        const key = getUserStorageKey();
        if (!key) return;
        const stored = localStorage.getItem(key);
        if (stored) {
            try {
                const data = JSON.parse(stored);
                tasks = data.tasks || [];
                notes = data.notes || '';
                streak = data.streak || 0;
            } catch (e) { console.warn('corrupt data'); }
        } else {
            tasks = [];
            notes = '';
            streak = 0;
        }
    }

    function saveUserData() {
        const key = getUserStorageKey();
        if (!key) return;
        localStorage.setItem(key, JSON.stringify({ tasks, notes, streak }));
    }

    function saveToStorage() {
        saveUserData();
    }

    function requestNotificationPermission() {
        if (Notification.permission !== 'granted' && Notification.permission !== 'denied') {
            Notification.requestPermission();
        }
    }

    // ---------------- Timer functions with pause ----------------
    function startTimerForTask(taskId, minutes) {
        // if timer exists and is paused, resume; otherwise start fresh
        let state = timerState[taskId];
        const display = document.getElementById(`timer-${taskId}`);
        if (!display) return;

        if (state && state.paused) {
            // resume
            state.paused = false;
            state.interval = setInterval(() => updateTimer(taskId), 1000);
        } else {
            // start new timer (clear any existing)
            if (state) clearInterval(state.interval);
            const remainingSeconds = minutes * 60;
            timerState[taskId] = {
                remainingSeconds,
                paused: false,
                interval: setInterval(() => updateTimer(taskId), 1000)
            };
        }
    }

    function pauseTimer(taskId) {
        const state = timerState[taskId];
        if (state && !state.paused) {
            clearInterval(state.interval);
            state.paused = true;
            state.interval = null;
        }
    }

    function updateTimer(taskId) {
        const state = timerState[taskId];
        if (!state) return;
        const display = document.getElementById(`timer-${taskId}`);
        if (!display) {
            // task row removed? clean up
            clearInterval(state.interval);
            delete timerState[taskId];
            return;
        }

        if (state.remainingSeconds <= 0) {
            clearInterval(state.interval);
            display.innerText = "0:00 ✓ done";
            if (Notification.permission === 'granted') {
                new Notification('⏰ Task timer finished!', { body: 'Great job, check your task.' });
            } else {
                alert('Timer finished!');
            }
            delete timerState[taskId];
            return;
        }

        const mins = Math.floor(state.remainingSeconds / 60);
        const secs = state.remainingSeconds % 60;
        display.innerText = `${mins}:${secs.toString().padStart(2, '0')}`;
        state.remainingSeconds--;
    }

    // ---------------- rendering ----------------
    function renderAll() {
        renderTaskList();
        updateStatsAndRing();
        renderNotes();
        renderCharts();
        renderCategoryTags();
        updateStreakDisplay();
        updateStreakFromTasks();
    }

    function renderTaskList() {
        const searchTerm = document.getElementById('searchInput').value.toLowerCase();
        const filtered = tasks.filter(t => t.name.toLowerCase().includes(searchTerm));
        const container = document.getElementById('taskList');
        container.innerHTML = '';
        filtered.forEach(task => {
            const state = timerState[task.id];
            let timerDisplayText = task.duration + ' min';
            if (state) {
                const mins = Math.floor(state.remainingSeconds / 60);
                const secs = state.remainingSeconds % 60;
                timerDisplayText = `${mins}:${secs.toString().padStart(2, '0')}`;
                if (state.paused) timerDisplayText += ' (paused)';
            }

            const li = document.createElement('li');
            li.className = 'task-item';
            li.innerHTML = `
                <div class="task-row">
                    <input type="checkbox" class="task-checkbox" data-id="${task.id}" ${task.completed ? 'checked' : ''}>
                    <span style="${task.completed ? 'text-decoration: line-through; opacity:0.7' : ''}"><strong>${task.name}</strong></span>
                    <span class="task-subject">${task.subject}</span>
                    <button class="edit-task" data-id="${task.id}" title="edit"><i class="fas fa-pencil-alt"></i></button>
                    <button class="delete-task" data-id="${task.id}" title="delete"><i class="fas fa-trash"></i></button>
                </div>
                <div class="task-row">
                    <i class="far fa-calendar"></i> ${task.date} <i class="far fa-clock" style="margin-left:8px;"></i> ${task.time}
                    <span class="countdown" id="timer-${task.id}">${timerDisplayText}</span>
                    <button class="timer-btn start-timer" data-id="${task.id}" data-duration="${task.duration}"><i class="fas fa-play"></i> start</button>
                    <button class="timer-btn pause-btn" data-id="${task.id}" title="pause timer"><i class="fas fa-pause"></i> pause</button>
                </div>
                ${task.notes ? `<small>📝 ${task.notes}</small>` : ''}
            `;
            container.appendChild(li);
        });

        // Attach event listeners
        document.querySelectorAll('.task-checkbox').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const id = Number(e.target.dataset.id);
                const task = tasks.find(t => t.id === id);
                if (task) {
                    task.completed = e.target.checked;
                    saveToStorage();
                    renderAll();
                }
            });
        });

        document.querySelectorAll('.delete-task').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = Number(e.currentTarget.dataset.id);
                if (confirm('Delete this task?')) {
                    tasks = tasks.filter(t => t.id !== id);
                    if (timerState[id]) {
                        clearInterval(timerState[id].interval);
                        delete timerState[id];
                    }
                    saveToStorage();
                    renderAll();
                }
            });
        });

        document.querySelectorAll('.edit-task').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = Number(e.currentTarget.dataset.id);
                const task = tasks.find(t => t.id === id);
                if (task) {
                    editingTaskId = id;
                    document.getElementById('modalTitle').innerText = 'edit task';
                    document.getElementById('modalIcon').className = 'fas fa-edit';
                    document.getElementById('taskName').value = task.name;
                    document.getElementById('taskSubject').value = task.subject;
                    document.getElementById('taskDate').value = task.date;
                    document.getElementById('taskTime').value = task.time;
                    document.getElementById('taskDuration').value = task.duration;
                    document.getElementById('taskNotes').value = task.notes || '';
                    document.getElementById('taskModal').style.display = 'flex';
                }
            });
        });

        document.querySelectorAll('.start-timer').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const id = Number(e.currentTarget.dataset.id);
                const duration = Number(e.currentTarget.dataset.duration);
                startTimerForTask(id, duration);
                renderTaskList(); // refresh to show updated timer display
            });
        });

        document.querySelectorAll('.pause-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const id = Number(e.currentTarget.dataset.id);
                pauseTimer(id);
                renderTaskList(); // refresh to show paused state
            });
        });
    }

    function updateStatsAndRing() {
        const total = tasks.length;
        const completed = tasks.filter(t => t.completed).length;
        const pending = total - completed;
        document.getElementById('completedTasks').innerText = completed;
        document.getElementById('totalTasks').innerText = total;
        document.getElementById('pendingTasks').innerText = pending;

        const percent = total ? Math.round((completed/total)*100) : 0;
        document.getElementById('ringPercent').innerText = percent+'%';
        const ring = document.getElementById('progressRing');
        const circumference = 2 * Math.PI * 40;
        const offset = circumference - (percent/100)*circumference;
        ring.style.strokeDasharray = `${circumference}`;
        ring.style.strokeDashoffset = offset;

        const today = new Date().toISOString().split('T')[0];
        const todayTasks = tasks.filter(t => t.date === today);
        document.getElementById('dailySummary').innerText = todayTasks.length;
    }

    function renderNotes() {
        document.getElementById('notesArea').value = notes;
    }
    document.getElementById('notesArea').addEventListener('input', (e) => {
        notes = e.target.value;
        saveToStorage();
    });

    function renderCharts() {
        const subjects = ['Mathematics','Physics','Chemistry','Biology','History','Geography','Political Science','Economics','English','Other'];
        const counts = subjects.map(sub => tasks.filter(t => t.subject === sub).length);
        const colors = ['#4f46e5','#8b5cf6','#ec4899','#f59e0b','#10b981','#3b82f6','#a855f7','#ef4444','#06b6d4','#6b7280'];

        if (!charts.doughnut) {
            const ctx1 = document.getElementById('doughnutChart').getContext('2d');
            charts.doughnut = new Chart(ctx1, { type: 'doughnut', data: { labels: subjects, datasets: [{ data: counts, backgroundColor: colors, borderWidth: 0 }] }, options: { cutout:'65%', plugins: { legend: { display: false } } } });
            const ctx2 = document.getElementById('barChart').getContext('2d');
            charts.bar = new Chart(ctx2, { type: 'bar', data: { labels: subjects, datasets: [{ label: 'tasks', data: counts, backgroundColor: colors, borderRadius: 8 }] }, options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { ticks: { font: { size: 10 } } } } } });
            const ctx3 = document.getElementById('weeklyChart').getContext('2d');
            charts.weekly = new Chart(ctx3, { type: 'line', data: { labels: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'], datasets: [{ label: 'tasks', data: [0,0,0,0,0,0,0], borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)', tension: 0.3, fill: true }] }, options: { plugins: { legend: { display: false } } } });
        } else {
            charts.doughnut.data.datasets[0].data = counts;
            charts.doughnut.update();
            charts.bar.data.datasets[0].data = counts;
            charts.bar.update();
        }

        const weekDays = [0,0,0,0,0,0,0];
        tasks.forEach(t => {
            const d = new Date(t.date);
            if (!isNaN(d)) {
                const day = d.getDay();
                const idx = day === 0 ? 6 : day-1;
                if (idx>=0 && idx<7) weekDays[idx] += 1;
            }
        });
        charts.weekly.data.datasets[0].data = weekDays;
        charts.weekly.update();
        document.getElementById('weeklySummary').innerHTML = `Mon ${weekDays[0]} · Tue ${weekDays[1]} · Wed ${weekDays[2]} · Thu ${weekDays[3]} · Fri ${weekDays[4]} · Sat ${weekDays[5]} · Sun ${weekDays[6]}`;
    }

    function renderCategoryTags() {
        const subjects = [...new Set(tasks.map(t=>t.subject))];
        const tagsDiv = document.getElementById('categoryTags');
        tagsDiv.innerHTML = '<h4 style="width:100%; margin-bottom:4px;">📚 subjects</h4>';
        subjects.forEach(s => {
            const span = document.createElement('span');
            span.className = 'category-badge';
            span.innerText = s;
            tagsDiv.appendChild(span);
        });
    }

    function updateStreakFromTasks() {
        const compDates = [...new Set(tasks.filter(t=>t.completed).map(t=>t.date))].sort();
        let streakCount = 0;
        const todayStr = new Date().toISOString().split('T')[0];
        if (compDates.includes(todayStr)) streakCount = 1;
        let prev = new Date(); prev.setDate(prev.getDate()-1);
        while (compDates.includes(prev.toISOString().split('T')[0])) {
            streakCount++;
            prev.setDate(prev.getDate()-1);
        }
        streak = streakCount;
        saveToStorage();
        document.getElementById('streakCount').innerText = streak;
    }

    function updateStreakDisplay() {
        document.getElementById('streakCount').innerText = streak;
    }

    function initCharts() {}

    // Modal logic
    const modal = document.getElementById('taskModal');
    document.getElementById('fabAdd').addEventListener('click', () => {
        editingTaskId = null;
        document.getElementById('modalTitle').innerText = 'create task';
        document.getElementById('modalIcon').className = 'fas fa-pen';
        document.getElementById('taskName').value = '';
        document.getElementById('taskSubject').value = 'Mathematics';
        document.getElementById('taskDate').value = '';
        document.getElementById('taskTime').value = '16:00';
        document.getElementById('taskDuration').value = '25';
        document.getElementById('taskNotes').value = '';
        modal.style.display = 'flex';
    });
    document.getElementById('showAddTaskModalBtn').addEventListener('click', () => {
        document.getElementById('fabAdd').click();
    });
    document.getElementById('closeModalBtn').addEventListener('click', () => modal.style.display = 'none');
    window.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });

    document.getElementById('saveTaskBtn').addEventListener('click', () => {
        const name = document.getElementById('taskName').value.trim();
        if (!name) return alert('task name required');
        const subject = document.getElementById('taskSubject').value;
        const date = document.getElementById('taskDate').value;
        const time = document.getElementById('taskTime').value;
        const duration = parseInt(document.getElementById('taskDuration').value) || 25;
        const notes = document.getElementById('taskNotes').value;

        if (editingTaskId) {
            const task = tasks.find(t => t.id === editingTaskId);
            if (task) {
                task.name = name;
                task.subject = subject;
                task.date = date;
                task.time = time;
                task.duration = duration;
                task.notes = notes;
            }
        } else {
            const newTask = {
                id: Date.now(),
                name, subject, date, time, duration, completed: false, notes
            };
            tasks.push(newTask);
        }
        saveToStorage();
        renderAll();
        modal.style.display = 'none';
        editingTaskId = null;
    });

    document.getElementById('searchInput').addEventListener('input', renderTaskList);

    document.getElementById('fullscreenBtn').addEventListener('click', () => {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen();
        else document.exitFullscreen();
    });

    document.getElementById('darkmodeToggle').addEventListener('click', () => {
        document.body.classList.toggle('dark');
        const icon = document.querySelector('#darkmodeToggle i');
        if (document.body.classList.contains('dark')) {
            icon.classList.remove('fa-moon'); icon.classList.add('fa-sun');
            localStorage.setItem('studyflow_dark', 'true');
        } else {
            icon.classList.remove('fa-sun'); icon.classList.add('fa-moon');
            localStorage.setItem('studyflow_dark', 'false');
        }
    });

    if (localStorage.getItem('studyflow_dark') === 'true') {
        document.body.classList.add('dark');
        document.querySelector('#darkmodeToggle i').classList.replace('fa-moon', 'fa-sun');
    }

    document.getElementById('resetAllBtn').addEventListener('click', () => {
        if (confirm('Delete all tasks, notes, and reset streak?')) {
            tasks = []; notes = ''; streak = 0;
            Object.values(timerState).forEach(t => clearInterval(t.interval));
            timerState = {};
            saveToStorage();
            renderAll();
        }
    });

    document.getElementById('clearCompletedBtn').addEventListener('click', () => {
        if (tasks.filter(t => t.completed).length === 0) return;
        if (confirm('Remove all completed tasks?')) {
            tasks = tasks.filter(t => !t.completed);
            saveToStorage();
            renderAll();
        }
    });

    document.getElementById('calendarViewBtn').addEventListener('click', () => {
        const picker = document.createElement('input');
        picker.type = 'date';
        picker.style.position = 'absolute'; picker.style.opacity = 0;
        document.body.appendChild(picker);
        picker.showPicker();
        picker.addEventListener('change', (e) => {
            const selDate = e.target.value;
            const dayTasks = tasks.filter(t => t.date === selDate).map(t => `• ${t.name} (${t.time})`).join('\n');
            alert(dayTasks || 'No tasks for this day');
            picker.remove();
        });
    });

    document.getElementById('currentDate').innerText = new Date().toLocaleDateString('en-US', { month:'short', day:'numeric' });

    tryAutoLogin().then( loggedIn => {
        if (!loggedIn) {
            loginContainer.style.display = 'block';
            app.style.display = 'none';
        }
    });
})();