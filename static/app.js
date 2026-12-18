const state = {
	user: null,
	courses: [],
	activeCourse: null,
	selectedCourseId: null,
	selectedYearId: null,
	selectedSemesterId: null,
	selectedUnitId: null,
	filterType: 'all',
	filterMode: 'all',
	searchQuery: ''
};

const TYPE_LABELS = {
	assignment: 'Assignment',
	cat: 'CAT',
	exam: 'Exam'
};

const MODE_LABELS = {
	online: 'Online',
	takeaway: 'Takeaway',
	sit_in: 'Sit-In'
};

const ROLE_LABELS = {
	admin: 'Coordinator',
	class_rep: 'Class Rep'
};

const $ = (sel) => document.querySelector(sel);

function esc(str) {
	return String(str ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function showToast(msg) {
	const el = $('#toast');
	el.textContent = msg;
	el.classList.remove('hidden');
	clearTimeout(showToast._t);
	showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

function showBanner(msg) {
	const el = $('#statusBanner');
	if (!msg) {
		el.classList.add('hidden');
		el.innerHTML = '';
		return;
	}
	el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn btn-sm btn-outline" id="bannerRetryBtn">Try again</button>`;
	el.classList.remove('hidden');
	$('#bannerRetryBtn')?.addEventListener('click', () => loadOverview(state.selectedCourseId));
}

async function apiFetch(url, options = {}) {
	const res = await fetch(url, {
		credentials: 'same-origin',
		...options
	});
	const contentType = res.headers.get('content-type') || '';
	const payload = contentType.includes('application/json') ? await res.json() : null;
	if (!res.ok) {
		const detail = payload?.detail;
		throw new Error(typeof detail === 'string' ? detail : 'Something went wrong. Please try again.');
	}
	return payload;
}

function formatDateTime(iso) {
	if (!iso) return 'No deadline';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return new Intl.DateTimeFormat('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(d);
}

function formatShortDate(iso) {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(d);
}

function toLocalInputValue(iso) {
	const d = iso ? new Date(iso) : new Date(Date.now() + 3 * 86400_000);
	if (Number.isNaN(d.getTime())) return '';
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getDeadlineInfo(iso) {
	const d = new Date(iso);
	const diffMs = d.getTime() - Date.now();
	const diffHours = diffMs / 3_600_000;
	if (diffMs < 0) {
		return {
			short: 'Done',
			label: 'Past',
			badgeCls: 'badge-past',
			slotCls: 'slot-done',
			tlCls: 'tl-ok',
			bucket: 'done'
		};
	}
	if (diffHours <= 48) {
		const hrs = Math.max(1, Math.round(diffHours));
		const short = hrs < 24 ? `${hrs}h left` : `${Math.ceil(diffHours / 24)}d left`;
		return {
			short,
			label: `Due in ${short.replace(' left', '')}`,
			badgeCls: 'badge-urgent',
			slotCls: 'slot-urgent',
			tlCls: 'tl-urgent',
			bucket: 'soon'
		};
	}
	if (diffHours <= 168) {
		const days = Math.ceil(diffHours / 24);
		return {
			short: `${days}d left`,
			label: `Due in ${days}d`,
			badgeCls: 'badge-soon',
			slotCls: 'slot-soon',
			tlCls: 'tl-soon',
			bucket: 'soon'
		};
	}
	const days = Math.round(diffHours / 24);
	return {
		short: formatShortDate(iso),
		label: `In ${days} days`,
		badgeCls: 'badge-ok',
		slotCls: 'slot-ok',
		tlCls: 'tl-ok',
		bucket: 'upcoming'
	};
}

function isClassRep() {
	return Boolean(state.user);
}

function canUpload() {
	return isClassRep() || Boolean(state.activeCourse?.allow_student_uploads);
}

function getSelectedYear() {
	const years = state.activeCourse?.academic_years || [];
	return years.find((y) => y.id === state.selectedYearId) || years[0] || null;
}

function getSelectedSemester() {
	const year = getSelectedYear();
	if (!year) return null;
	const sems = year.semesters || [];
	return sems.find((s) => s.id === state.selectedSemesterId) || sems[0] || null;
}

function persistSelection() {
	try {
		if (state.selectedCourseId) localStorage.setItem('unitrack_course', String(state.selectedCourseId));
		if (state.selectedYearId) localStorage.setItem('unitrack_year', String(state.selectedYearId));
		if (state.selectedSemesterId) localStorage.setItem('unitrack_sem', String(state.selectedSemesterId));
	} catch {}
}

function restoreSavedSelection() {
	try {
		const c = Number(localStorage.getItem('unitrack_course'));
		const y = Number(localStorage.getItem('unitrack_year'));
		const s = Number(localStorage.getItem('unitrack_sem'));
		if (c) state.selectedCourseId = c;
		if (y) state.selectedYearId = y;
		if (s) state.selectedSemesterId = s;
	} catch {}
}

function ensureValidSelection() {
	const course = state.activeCourse;
	if (!course) {
		state.selectedYearId = null;
		state.selectedSemesterId = null;
		state.selectedUnitId = null;
		return;
	}
	state.selectedCourseId = course.id;
	const years = course.academic_years || [];
	if (!years.some((y) => y.id === state.selectedYearId)) {
		const populatedYear = years.find((y) => (y.semesters || []).some((s) => (s.units || []).length > 0));
		state.selectedYearId = (populatedYear || years[0])?.id ?? null;
	}
	const year = getSelectedYear();
	const sems = year?.semesters || [];
	if (!sems.some((s) => s.id === state.selectedSemesterId)) {
		const populatedSem = sems.find((s) => (s.units || []).length > 0);
		state.selectedSemesterId = (populatedSem || sems[0])?.id ?? null;
	}
	const sem = getSelectedSemester();
	const units = sem?.units || [];
	if (state.selectedUnitId && !units.some((u) => u.id === state.selectedUnitId)) {
		state.selectedUnitId = null;
	}
	persistSelection();
}

async function loadAuth() {
	try {
		const data = await apiFetch('/api/auth/me');
		state.user = data.authenticated ? data.user : null;
	} catch {
		state.user = null;
	}
}

async function loadOverview(courseId = state.selectedCourseId) {
	try {
		showBanner('');
		const query = courseId ? `?course_id=${encodeURIComponent(courseId)}` : '';
		const data = await apiFetch(`/api/overview${query}`);
		state.courses = data.courses || [];
		state.activeCourse = data.active_course || null;
		ensureValidSelection();
		renderAll();
	} catch {
		showBanner('Unable to load your schedule. Check your connection and try again.');
	}
}

/* ================= MODAL ================= */

function openModal(title, htmlContent, onBind) {
	$('#modalTitle').textContent = title;
	const body = $('#modalBody');
	body.innerHTML = htmlContent;
	$('#modalBackdrop').classList.remove('hidden');
	document.body.style.overflow = 'hidden';
	if (onBind) onBind(body);
}

function closeModal() {
	$('#modalBackdrop').classList.add('hidden');
	$('#modalBody').innerHTML = '';
	document.body.style.overflow = '';
}

/* ================= TOPBAR ================= */

function renderTopbar() {
	const courseWrap = $('#topbarCourseWrap');
	const rep = isClassRep();
	if (state.courses.length > 0) {
		courseWrap.innerHTML = `
			<select id="topCourseSelect" class="course-select" aria-label="Select course">
				${state.courses
					.map(
						(c) =>
							`<option value="${c.id}" ${c.id === state.activeCourse?.id ? 'selected' : ''}>${esc(c.code)} — ${esc(c.name)}</option>`
					)
					.join('')}
			</select>
			${
				rep
					? `<div class="inline-crud">
						<button type="button" class="icon-btn icon-btn-sm" id="topAddCourseBtn" title="Add course" aria-label="Add course">+</button>
						<button type="button" class="icon-btn icon-btn-sm" id="topEditCourseBtn" title="Edit course" aria-label="Edit course">✎</button>
						<button type="button" class="icon-btn icon-btn-sm" id="topDelCourseBtn" title="Delete course" aria-label="Delete course">×</button>
					</div>`
					: ''
			}
		`;
		$('#topCourseSelect')?.addEventListener('change', (e) => {
			state.selectedUnitId = null;
			state.selectedYearId = null;
			state.selectedSemesterId = null;
			loadOverview(Number(e.target.value));
		});
		$('#topAddCourseBtn')?.addEventListener('click', () => openCourseModal());
		$('#topEditCourseBtn')?.addEventListener('click', () => state.activeCourse && openCourseModal(state.activeCourse));
		$('#topDelCourseBtn')?.addEventListener('click', () => state.activeCourse && confirmDeleteCourse(state.activeCourse));
	} else {
		courseWrap.innerHTML = '';
	}

	const quickUploadBtn = $('#quickUploadBtn');
	const hasUnits = (getSelectedSemester()?.units || []).length > 0;
	quickUploadBtn.classList.toggle('hidden', !(canUpload() && hasUnits));

	const mobileUploadLabel = $('#mobileUploadNavLabel');
	if (mobileUploadLabel) {
		mobileUploadLabel.textContent = canUpload() ? 'Upload' : 'Rep Sign In';
	}

	const authEl = $('#authControls');
	if (rep) {
		authEl.innerHTML = `
			<button type="button" id="manageAccountsBtn" class="rep-pill" title="Manage Class-Rep Accounts">
				<span>${esc(state.user.full_name.split(' ')[0])}</span>
			</button>
			<button type="button" id="logoutBtn" class="btn btn-sm btn-outline">Sign out</button>
		`;
		$('#manageAccountsBtn')?.addEventListener('click', openAccountsModal);
		$('#logoutBtn')?.addEventListener('click', async () => {
			await apiFetch('/api/auth/logout', { method: 'POST' });
			state.user = null;
			showToast('Signed out');
			renderAll();
		});
	} else {
		authEl.innerHTML = `<button type="button" id="loginBtn" class="btn btn-sm btn-outline">Class Rep</button>`;
		$('#loginBtn')?.addEventListener('click', openLoginModal);
	}
}

/* ================= VISUAL HELPERS ================= */

function renderProgressRing(doneCount, soonCount, upcomingCount) {
	const total = doneCount + soonCount + upcomingCount;
	const r = 34;
	const C = 2 * Math.PI * r;
	if (total === 0) {
		return `
			<div class="ring-wrap">
				<svg class="ring-svg" viewBox="0 0 84 84" aria-hidden="true">
					<circle class="ring-track" cx="42" cy="42" r="${r}" />
				</svg>
				<div class="ring-center">
					<span class="ring-num">0</span>
					<span class="ring-lbl">Tasks</span>
				</div>
			</div>
		`;
	}

	const doneLen = (doneCount / total) * C;
	const soonLen = (soonCount / total) * C;
	const upLen = (upcomingCount / total) * C;

	return `
		<div class="ring-wrap" role="img" aria-label="${total} total assessments: ${doneCount} completed, ${soonCount} due this week, ${upcomingCount} upcoming">
			<svg class="ring-svg" viewBox="0 0 84 84" aria-hidden="true">
				<circle class="ring-track" cx="42" cy="42" r="${r}" />
				${
					doneLen > 0
						? `<circle class="ring-fill-done" cx="42" cy="42" r="${r}" stroke-dasharray="${doneLen} ${C}" stroke-dashoffset="0" />`
						: ''
				}
				${
					soonLen > 0
						? `<circle class="ring-fill-soon" cx="42" cy="42" r="${r}" stroke-dasharray="${soonLen} ${C}" stroke-dashoffset="${-doneLen}" />`
						: ''
				}
				${
					upLen > 0
						? `<circle class="ring-fill-upcoming" cx="42" cy="42" r="${r}" stroke-dasharray="${upLen} ${C}" stroke-dashoffset="${-(doneLen + soonLen)}" />`
						: ''
				}
			</svg>
			<div class="ring-center">
				<span class="ring-num">${total}</span>
				<span class="ring-lbl">Tasks</span>
			</div>
		</div>
	`;
}

function renderMatrixSlot(items, unitId, defaultType, defaultTitleHint) {
	const rep = isClassRep();
	if (!items || items.length === 0) {
		if (rep) {
			return `<button type="button" class="slot-empty" data-slot-add="${unitId}" data-slot-type="${defaultType}" data-slot-hint="${esc(defaultTitleHint)}">+ Add</button>`;
		}
		return `<div class="slot-empty">—</div>`;
	}
	return items
		.map((item) => {
			const info = getDeadlineInfo(item.deadline);
			return `
				<button type="button" class="slot-pill ${info.slotCls}" data-open-assessment="${item.id}" title="${esc(item.title)} (${MODE_LABELS[item.mode] || item.mode})">
					<span class="slot-main">${esc(info.short)}</span>
					<span class="slot-mode">${MODE_LABELS[item.mode] || item.mode}${item.has_attachment ? ' · File' : ''}</span>
				</button>
			`;
		})
		.join('');
}

/* ================= MAIN SINGLE-YEAR / SINGLE-SEMESTER VIEW ================= */

function renderMain() {
	const root = $('#mainView');
	const course = state.activeCourse;
	const rep = isClassRep();

	if (!course) {
		root.innerHTML = `
			<div class="empty-state">
				<h2>No Course Yet</h2>
				<p>Create a course to start tracking assignments, CATs, and exams.</p>
				${
					rep
						? `<button type="button" class="btn btn-primary" id="emptyCreateCourse">Add Course</button>`
						: `<button type="button" class="btn btn-primary" id="emptyLoginBtn">Class Rep Sign In</button>`
				}
			</div>
		`;
		$('#emptyCreateCourse')?.addEventListener('click', () => openCourseModal());
		$('#emptyLoginBtn')?.addEventListener('click', openLoginModal);
		return;
	}

	const years = course.academic_years || [];
	const year = getSelectedYear();
	const sems = year?.semesters || [];
	const sem = getSelectedSemester();
	const units = sem?.units || [];

	// Gather assessments ONLY for the single selected year & single selected semester
	const allAssessments = [];
	for (const u of units) {
		for (const a of u.assessments || []) {
			allAssessments.push({ ...a, unit: u });
		}
	}
	allAssessments.sort((a, b) => new Date(a.deadline) - new Date(b.deadline));

	const doneItems = allAssessments.filter((a) => getDeadlineInfo(a.deadline).bucket === 'done');
	const soonItems = allAssessments.filter((a) => getDeadlineInfo(a.deadline).bucket === 'soon');
	const upcomingOnly = allAssessments.filter((a) => getDeadlineInfo(a.deadline).bucket === 'upcoming');
	const upcomingAll = allAssessments.filter((a) => new Date(a.deadline).getTime() >= Date.now());

	const assignCount = allAssessments.filter((a) => a.type === 'assignment').length;
	const catCount = allAssessments.filter((a) => a.type === 'cat').length;
	const examCount = allAssessments.filter((a) => a.type === 'exam').length;
	const totalA = Math.max(1, allAssessments.length);

	const q = state.searchQuery.trim().toLowerCase();
	const filteredAssessments = allAssessments.filter((a) => {
		if (state.selectedUnitId && a.unit_id !== state.selectedUnitId) return false;
		if (state.filterType !== 'all' && a.type !== state.filterType) return false;
		if (state.filterMode !== 'all' && a.mode !== state.filterMode) return false;
		if (q) {
			const hay = `${a.title} ${a.unit.code} ${a.unit.title} ${a.unit.lecturer} ${a.venue_or_link} ${a.instructions}`.toLowerCase();
			if (!hay.includes(q)) return false;
		}
		return true;
	});

	const selectedUnit = units.find((u) => u.id === state.selectedUnitId) || null;

	root.innerHTML = `
		<!-- Course Header -->
		<section class="hero-header">
			<div>
				<p class="course-eyebrow">${esc(course.code)}${course.institution ? ` · ${esc(course.institution)}` : ''}</p>
				<h1>${esc(course.name)}</h1>
			</div>
			<div class="hero-actions">
				${
					state.courses.length > 1
						? `<select id="mobileCourseSelect" class="course-select mobile-course-select" aria-label="Course">
							${state.courses.map((c) => `<option value="${c.id}" ${c.id === course.id ? 'selected' : ''}>${esc(c.code)} — ${esc(c.name)}</option>`).join('')}
						</select>`
						: ''
				}
				${
					canUpload() && units.length > 0
						? `<button type="button" class="btn btn-primary" id="heroUploadBtn">+ Upload CAT / Assignment</button>`
						: ''
				}
				${rep && sem ? `<button type="button" class="btn btn-tonal" id="heroAddUnitBtn">+ Add Unit</button>` : ''}
			</div>
		</section>

		<!-- Single-Year & Single-Semester Switcher -->
		<section class="period-switcher" aria-label="Academic year and semester">
			<div class="period-group">
				<span class="period-label">Academic Year</span>
				${
					years.length > 0
						? `<div class="segmented" role="tablist" aria-label="Select academic year">
							${years
								.map(
									(y) =>
										`<button type="button" role="tab" aria-selected="${y.id === year?.id}" class="seg-btn ${y.id === year?.id ? 'active' : ''}" data-pick-year="${y.id}">${esc(y.label)}</button>`
								)
								.join('')}
						</div>`
						: `<span class="visual-sub">No years yet</span>`
				}
				${
					rep
						? `<div class="inline-crud">
							<button type="button" class="icon-btn icon-btn-sm" id="addYearBtn" title="Add academic year" aria-label="Add academic year">+</button>
							${year ? `<button type="button" class="icon-btn icon-btn-sm" id="editYearBtn" title="Edit ${esc(year.label)}" aria-label="Edit academic year">✎</button>` : ''}
							${year ? `<button type="button" class="icon-btn icon-btn-sm" id="delYearBtn" title="Delete ${esc(year.label)}" aria-label="Delete academic year">×</button>` : ''}
						</div>`
						: ''
				}
			</div>

			<div class="period-group">
				<span class="period-label">Semester</span>
				${
					sems.length > 0
						? `<div class="segmented" role="tablist" aria-label="Select semester">
							${sems
								.map(
									(s) =>
										`<button type="button" role="tab" aria-selected="${s.id === sem?.id}" class="seg-btn ${s.id === sem?.id ? 'active' : ''}" data-pick-sem="${s.id}">${esc(s.label)}</button>`
								)
								.join('')}
						</div>`
						: `<span class="visual-sub">No semesters</span>`
				}
				${
					rep && year
						? `<div class="inline-crud">
							<button type="button" class="icon-btn icon-btn-sm" id="addSemBtn" title="Add semester" aria-label="Add semester">+</button>
							${sem ? `<button type="button" class="icon-btn icon-btn-sm" id="editSemBtn" title="Edit ${esc(sem.label)}" aria-label="Edit semester">✎</button>` : ''}
							${sem ? `<button type="button" class="icon-btn icon-btn-sm" id="delSemBtn" title="Delete ${esc(sem.label)}" aria-label="Delete semester">×</button>` : ''}
						</div>`
						: ''
				}
			</div>
		</section>

		<!-- Visual Tracking Dashboard (Semester Progress + Upcoming Timeline) -->
		<section class="visual-overview" id="sec-timeline">
			<div class="visual-card">
				<div class="visual-card-head">
					<h2>${year && sem ? `${esc(year.label)} · ${esc(sem.label)}` : 'Semester Progress'}</h2>
					<span class="visual-sub">${units.length} ${units.length === 1 ? 'unit' : 'units'}</span>
				</div>

				<div class="progress-hero">
					${renderProgressRing(doneItems.length, soonItems.length, upcomingOnly.length)}
					<div class="legend-stack">
						<div class="legend-row">
							<span class="legend-left"><span class="dot dot-soon"></span>Due within 7 days</span>
							<strong>${soonItems.length}</strong>
						</div>
						<div class="legend-row">
							<span class="legend-left"><span class="dot dot-upcoming"></span>Later this semester</span>
							<strong>${upcomingOnly.length}</strong>
						</div>
						<div class="legend-row">
							<span class="legend-left"><span class="dot dot-done"></span>Completed / Past</span>
							<strong>${doneItems.length}</strong>
						</div>
					</div>
				</div>

				<div class="type-bar-wrap">
					<div class="stacked-bar" aria-hidden="true">
						${assignCount > 0 ? `<span class="sb-seg sb-assign" style="width:${(assignCount / totalA) * 100}%"></span>` : ''}
						${catCount > 0 ? `<span class="sb-seg sb-cat" style="width:${(catCount / totalA) * 100}%"></span>` : ''}
						${examCount > 0 ? `<span class="sb-seg sb-exam" style="width:${(examCount / totalA) * 100}%"></span>` : ''}
					</div>
					<div class="type-counts">
						<span><strong>${assignCount}</strong> Assignments</span>
						<span><strong>${catCount}</strong> CATs</span>
						<span><strong>${examCount}</strong> Exams</span>
					</div>
				</div>
			</div>

			<div class="visual-card">
				<div class="visual-card-head">
					<h2>Next Deadlines</h2>
					<span class="visual-sub">${upcomingAll.length} upcoming</span>
				</div>
				${
					upcomingAll.length === 0
						? `<div class="empty-state" style="margin:auto 0;">All clear for this semester.</div>`
						: `<div class="timeline-list">
							${upcomingAll
								.slice(0, 4)
								.map((a) => {
									const info = getDeadlineInfo(a.deadline);
									return `
										<button type="button" class="tl-item" data-open-assessment="${a.id}">
											<span class="tl-countdown ${info.tlCls}">${esc(info.short)}</span>
											<span class="tl-body">
												<span class="tl-title">${esc(a.title)}</span>
												<span class="tl-meta"><strong>${esc(a.unit.code)}</strong> · ${esc(formatDateTime(a.deadline))}</span>
											</span>
											<span class="tl-right">
												<span class="badge badge-${a.type}">${TYPE_LABELS[a.type] || a.type}</span>
												<span class="badge badge-${a.mode}">${MODE_LABELS[a.mode] || a.mode}</span>
											</span>
										</button>
									`;
								})
								.join('')}
						</div>`
				}
			</div>
		</section>

		<!-- Visual Unit Assessment Tracker Matrix -->
		<section class="section-block" id="sec-tracker">
			<div class="section-head">
				<div>
					<h2>Unit Tracker</h2>
					<span class="section-sub">Tap any slot to view details, or tap a unit to filter tasks below</span>
				</div>
				<div class="hero-actions">
					${
						selectedUnit
							? `<button type="button" class="btn btn-sm btn-outline" id="clearUnitFilterBtn">Show all units</button>`
							: ''
					}
					${rep && sem ? `<button type="button" class="btn btn-sm btn-tonal" id="secAddUnitBtn">+ Add Unit</button>` : ''}
				</div>
			</div>

			${
				units.length === 0
					? `<div class="empty-state">No units added to ${sem ? esc(sem.label) : 'this semester'} yet.</div>`
					: `<div class="matrix-wrap">
						<div class="matrix-header" aria-hidden="true">
							<span>Unit &amp; Lecturer</span>
							<span>Assignments</span>
							<span>CAT 1</span>
							<span>CAT 2</span>
							<span>End-Sem Exam</span>
						</div>
						${units
							.map((u) => {
								const list = u.assessments || [];
								const assigns = list.filter((x) => x.type === 'assignment');
								const cats = list.filter((x) => x.type === 'cat');
								const exams = list.filter((x) => x.type === 'exam');
								const cat1 = cats[0] ? [cats[0]] : [];
								const cat2 = cats.slice(1);
								const isSel = u.id === state.selectedUnitId;

								return `
									<div class="matrix-row ${isSel ? 'selected' : ''}">
										<div class="matrix-unit-col">
											<div class="matrix-unit-top">
												<span class="unit-code">${esc(u.code)}</span>
												${
													rep
														? `<div class="inline-crud">
															<button type="button" class="icon-btn icon-btn-sm" data-upload-for-unit="${u.id}" title="Upload for ${esc(u.code)}" aria-label="Upload for ${esc(u.code)}">+</button>
															<button type="button" class="icon-btn icon-btn-sm" data-edit-unit="${u.id}" title="Edit ${esc(u.code)}" aria-label="Edit unit">✎</button>
															<button type="button" class="icon-btn icon-btn-sm" data-del-unit="${u.id}" title="Delete ${esc(u.code)}" aria-label="Delete unit">×</button>
														</div>`
														: ''
												}
											</div>
											<button type="button" class="unit-title-btn" data-filter-unit="${u.id}">${esc(u.title)}</button>
											<p class="unit-lec">${esc(u.lecturer)}</p>
										</div>

										<div class="matrix-cell">
											<span class="cell-mobile-label">Assignments</span>
											${renderMatrixSlot(assigns, u.id, 'assignment', 'Assignment 1')}
										</div>
										<div class="matrix-cell">
											<span class="cell-mobile-label">CAT 1</span>
											${renderMatrixSlot(cat1, u.id, 'cat', 'CAT 1')}
										</div>
										<div class="matrix-cell">
											<span class="cell-mobile-label">CAT 2</span>
											${renderMatrixSlot(cat2, u.id, 'cat', 'CAT 2')}
										</div>
										<div class="matrix-cell">
											<span class="cell-mobile-label">Exam</span>
											${renderMatrixSlot(exams, u.id, 'exam', `End-of-Semester Exam — ${u.code}`)}
										</div>
									</div>
								`;
							})
							.join('')}
					</div>`
			}
		</section>

		<!-- Detailed Assessments List -->
		<section class="section-block" id="sec-assessments">
			<div class="section-head">
				<div>
					<h2>${selectedUnit ? `${esc(selectedUnit.code)} — ${esc(selectedUnit.title)}` : 'All Assignments, CATs & Exams'}</h2>
				</div>
				${
					canUpload() && units.length > 0
						? `<button type="button" class="btn btn-sm btn-primary" id="secUploadBtn">+ Upload</button>`
						: ''
				}
			</div>

			<div class="filter-bar">
				<input
					type="search"
					id="assessmentSearch"
					class="search-input"
					placeholder="Search unit, lecturer, or title..."
					value="${esc(state.searchQuery)}"
					aria-label="Search assessments"
				/>

				<div class="chip-row" role="group" aria-label="Filter by type">
					${[
						['all', 'All'],
						['assignment', 'Assignments'],
						['cat', 'CATs'],
						['exam', 'Exams']
					]
						.map(
							([val, lbl]) =>
								`<button type="button" class="chip ${state.filterType === val ? 'active' : ''}" data-filter-type="${val}">${lbl}</button>`
						)
						.join('')}
				</div>

				<div class="chip-row" role="group" aria-label="Filter by mode">
					${[
						['all', 'All Modes'],
						['online', 'Online'],
						['takeaway', 'Takeaway'],
						['sit_in', 'Sit-In']
					]
						.map(
							([val, lbl]) =>
								`<button type="button" class="chip ${state.filterMode === val ? 'active' : ''}" data-filter-mode="${val}">${lbl}</button>`
						)
						.join('')}
				</div>
			</div>

			${
				filteredAssessments.length === 0
					? `<div class="empty-state">No tasks match your filters.</div>`
					: `<div class="assessments-list">
						${filteredAssessments
							.map((a) => {
								const info = getDeadlineInfo(a.deadline);
								const isUrl = /^https?:\/\//i.test(a.venue_or_link || '');
								const venueLabel = isUrl ? 'Online portal' : a.venue_or_link;
								return `
									<article class="assessment-row">
										<div class="assessment-main">
											<div class="assessment-badges">
												<span class="badge badge-${a.type}">${TYPE_LABELS[a.type] || a.type}</span>
												<span class="badge badge-${a.mode}">${MODE_LABELS[a.mode] || a.mode}</span>
												<span class="unit-code-inline">${esc(a.unit.code)} · ${esc(a.unit.lecturer)}</span>
											</div>
											<button type="button" class="assessment-title-btn" data-open-assessment="${a.id}">${esc(a.title)}</button>
											<p class="assessment-sub">
												${venueLabel ? `${esc(venueLabel)}${a.instructions ? ' · ' : ''}` : ''}${a.instructions ? esc(a.instructions.slice(0, 100)) + (a.instructions.length > 100 ? '…' : '') : ''}
											</p>
										</div>

										<div class="assessment-deadline-col">
											<span class="deadline-exact">${esc(formatDateTime(a.deadline))}</span>
											<span class="badge ${info.badgeCls}">${esc(info.label)}</span>
										</div>

										<div class="assessment-actions">
											${
												a.has_attachment
													? `<a class="btn btn-sm btn-tonal" href="${esc(a.attachment_url)}" download="${esc(a.attachment_name)}">Download</a>`
													: ''
											}
											<button type="button" class="btn btn-sm btn-outline" data-open-assessment="${a.id}">Details</button>
											${
												rep
													? `<button type="button" class="icon-btn icon-btn-sm" data-edit-assessment="${a.id}" title="Edit" aria-label="Edit">✎</button>
													   <button type="button" class="icon-btn icon-btn-sm" data-del-assessment="${a.id}" title="Delete" aria-label="Delete">×</button>`
													: ''
											}
										</div>
									</article>
								`;
							})
							.join('')}
					</div>`
			}
		</section>
	`;

	// Wire period switcher (single active year + single active semester)
	root.querySelectorAll('[data-pick-year]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.selectedYearId = Number(btn.dataset.pickYear);
			const nextYr = getSelectedYear();
			const popSem = (nextYr?.semesters || []).find((s) => (s.units || []).length > 0);
			state.selectedSemesterId = (popSem || nextYr?.semesters?.[0])?.id ?? null;
			state.selectedUnitId = null;
			persistSelection();
			renderAll();
		});
	});

	root.querySelectorAll('[data-pick-sem]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.selectedSemesterId = Number(btn.dataset.pickSem);
			state.selectedUnitId = null;
			persistSelection();
			renderAll();
		});
	});

	$('#mobileCourseSelect')?.addEventListener('change', (e) => {
		state.selectedUnitId = null;
		state.selectedYearId = null;
		state.selectedSemesterId = null;
		loadOverview(Number(e.target.value));
	});

	$('#addYearBtn')?.addEventListener('click', () => openYearModal(course.id));
	$('#editYearBtn')?.addEventListener('click', () => year && openYearModal(course.id, year));
	$('#delYearBtn')?.addEventListener('click', () => year && confirmDeleteYear(year));
	$('#addSemBtn')?.addEventListener('click', () => year && openSemesterModal(year.id));
	$('#editSemBtn')?.addEventListener('click', () => year && sem && openSemesterModal(year.id, sem));
	$('#delSemBtn')?.addEventListener('click', () => sem && confirmDeleteSemester(sem));

	$('#heroUploadBtn')?.addEventListener('click', () => openAssessmentModal(state.selectedUnitId));
	$('#secUploadBtn')?.addEventListener('click', () => openAssessmentModal(state.selectedUnitId));
	$('#heroAddUnitBtn')?.addEventListener('click', () => sem && openUnitModal(sem.id));
	$('#secAddUnitBtn')?.addEventListener('click', () => sem && openUnitModal(sem.id));
	$('#clearUnitFilterBtn')?.addEventListener('click', () => {
		state.selectedUnitId = null;
		renderMain();
	});

	$('#assessmentSearch')?.addEventListener('input', (e) => {
		state.searchQuery = e.target.value;
		const pos = e.target.selectionStart;
		renderMain();
		const el = $('#assessmentSearch');
		if (el) {
			el.focus();
			if (pos !== null) el.setSelectionRange(pos, pos);
		}
	});

	root.querySelectorAll('[data-filter-type]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.filterType = btn.dataset.filterType;
			renderMain();
		});
	});
	root.querySelectorAll('[data-filter-mode]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.filterMode = btn.dataset.filterMode;
			renderMain();
		});
	});
	root.querySelectorAll('[data-filter-unit]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const uid = Number(btn.dataset.filterUnit);
			state.selectedUnitId = state.selectedUnitId === uid ? null : uid;
			renderMain();
		});
	});

	root.querySelectorAll('[data-slot-add]').forEach((btn) => {
		btn.addEventListener('click', () => {
			openAssessmentModal(Number(btn.dataset.slotAdd), null, {
				type: btn.dataset.slotType,
				titleHint: btn.dataset.slotHint
			});
		});
	});
	root.querySelectorAll('[data-upload-for-unit]').forEach((btn) => {
		btn.addEventListener('click', () => openAssessmentModal(Number(btn.dataset.uploadForUnit)));
	});
	root.querySelectorAll('[data-edit-unit]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const u = units.find((item) => item.id === Number(btn.dataset.editUnit));
			if (u && sem) openUnitModal(sem.id, u);
		});
	});
	root.querySelectorAll('[data-del-unit]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const u = units.find((item) => item.id === Number(btn.dataset.delUnit));
			if (u) confirmDeleteUnit(u);
		});
	});

	root.querySelectorAll('[data-open-assessment]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const item = allAssessments.find((x) => x.id === Number(btn.dataset.openAssessment));
			if (item) openAssessmentDetailModal(item);
		});
	});
	root.querySelectorAll('[data-edit-assessment]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const item = allAssessments.find((x) => x.id === Number(btn.dataset.editAssessment));
			if (item) openAssessmentModal(item.unit_id, item);
		});
	});
	root.querySelectorAll('[data-del-assessment]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const item = allAssessments.find((x) => x.id === Number(btn.dataset.delAssessment));
			if (item) confirmDeleteAssessment(item);
		});
	});
}

function renderAll() {
	renderTopbar();
	renderMain();
}

/* ================= AUTH & ACCOUNTS MODALS ================= */

function openLoginModal() {
	openModal(
		'Class Rep Sign In',
		`
		<p class="field-hint" style="margin:0;">Sign in to manage courses, units, assignments, CATs, and exams.</p>
		<form id="loginForm" class="form-grid">
			<div id="loginErr" class="form-error hidden"></div>
			<div class="field">
				<label for="loginIdent">Username or Email</label>
				<input id="loginIdent" name="identifier" required autocomplete="username" />
			</div>
			<div class="field">
				<label for="loginPass">Password</label>
				<input id="loginPass" name="password" type="password" required autocomplete="current-password" />
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelLogin">Cancel</button>
				<button type="submit" class="btn btn-primary">Sign In</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelLogin').addEventListener('click', closeModal);
			body.querySelector('#loginForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#loginErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				try {
					const res = await apiFetch('/api/auth/login', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							identifier: fd.get('identifier'),
							password: fd.get('password')
						})
					});
					state.user = res.user;
					closeModal();
					showToast(`Signed in as ${res.user.full_name}`);
					renderAll();
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function openAccountsModal() {
	openModal('Class Reps', `<p class="field-hint">Loading...</p>`);
	try {
		const users = await apiFetch('/api/auth/users');
		openModal(
			'Class Reps',
			`
			<div class="users-table">
				${users
					.map(
						(u) => `
						<div class="user-row">
							<div class="user-row-meta">
								<strong>${esc(u.full_name)}</strong>
								<span>${esc(u.email)} · ${ROLE_LABELS[u.role] || 'Class Rep'}</span>
							</div>
							${
								u.id !== state.user?.id
									? `<button type="button" class="btn btn-sm btn-danger" data-del-user="${u.id}">Remove</button>`
									: `<span class="badge badge-ok">You</span>`
							}
						</div>
					`
					)
					.join('')}
			</div>
			<h3 style="font-size:0.95rem;margin-top:4px;">Add Class Rep</h3>
			<form id="createUserForm" class="form-grid">
				<div id="userErr" class="form-error hidden"></div>
				<div class="form-row-2">
					<div class="field">
						<label for="uUsername">Username</label>
						<input id="uUsername" name="username" required minlength="3" />
					</div>
					<div class="field">
						<label for="uFullName">Full Name</label>
						<input id="uFullName" name="full_name" required />
					</div>
				</div>
				<div class="form-row-2">
					<div class="field">
						<label for="uEmail">Email</label>
						<input id="uEmail" name="email" type="email" required />
					</div>
					<div class="field">
						<label for="uPass">Password</label>
						<input id="uPass" name="password" type="password" required minlength="6" />
					</div>
				</div>
				<div class="modal-actions">
					<button type="button" class="btn btn-outline" id="closeAccBtn">Close</button>
					<button type="submit" class="btn btn-primary">Create Account</button>
				</div>
			</form>
			`,
			(body) => {
				body.querySelector('#closeAccBtn').addEventListener('click', closeModal);
				body.querySelectorAll('[data-del-user]').forEach((btn) => {
					btn.addEventListener('click', async () => {
						if (!confirm('Remove this class-rep account?')) return;
						try {
							await apiFetch(`/api/auth/users/${btn.dataset.delUser}`, { method: 'DELETE' });
							showToast('Account removed');
							openAccountsModal();
						} catch (err) {
							showToast(err.message);
						}
					});
				});
				body.querySelector('#createUserForm').addEventListener('submit', async (e) => {
					e.preventDefault();
					const errBox = body.querySelector('#userErr');
					errBox.classList.add('hidden');
					const fd = new FormData(e.target);
					try {
						await apiFetch('/api/auth/users', {
							method: 'POST',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								username: fd.get('username'),
								full_name: fd.get('full_name'),
								email: fd.get('email'),
								password: fd.get('password'),
								role: 'class_rep'
							})
						});
						showToast('Account created');
						openAccountsModal();
					} catch (err) {
						errBox.textContent = err.message;
						errBox.classList.remove('hidden');
					}
				});
			}
		);
	} catch (err) {
		closeModal();
		showToast(err.message);
	}
}

/* ================= CRUD MODALS ================= */

function openCourseModal(existing = null) {
	openModal(
		existing ? 'Edit Course' : 'Add Course',
		`
		<form id="courseForm" class="form-grid">
			<div id="courseErr" class="form-error hidden"></div>
			<div class="form-row-2">
				<div class="field">
					<label for="cCode">Code</label>
					<input id="cCode" name="code" required value="${esc(existing?.code || '')}" placeholder="BSCS" />
				</div>
				<div class="field">
					<label for="cInst">School / Department</label>
					<input id="cInst" name="institution" value="${esc(existing?.institution || '')}" />
				</div>
			</div>
			<div class="field">
				<label for="cName">Course Name</label>
				<input id="cName" name="name" required value="${esc(existing?.name || '')}" placeholder="BSc. Computer Science" />
			</div>
			<label class="checkbox-row">
				<input type="checkbox" name="allow_student_uploads" ${existing?.allow_student_uploads ? 'checked' : ''} />
				<span>Allow classmates to upload CATs &amp; assignments without signing in</span>
			</label>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelCourse">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save' : 'Create Course'}</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelCourse').addEventListener('click', closeModal);
			body.querySelector('#courseForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#courseErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				try {
					const res = await apiFetch(existing ? `/api/courses/${existing.id}` : '/api/courses', {
						method: existing ? 'PATCH' : 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							code: fd.get('code'),
							name: fd.get('name'),
							institution: fd.get('institution'),
							allow_student_uploads: fd.get('allow_student_uploads') === 'on'
						})
					});
					closeModal();
					showToast(existing ? 'Course updated' : 'Course created');
					await loadOverview(res.id);
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function confirmDeleteCourse(course) {
	if (!confirm(`Delete "${course.code} — ${course.name}" and all its records?`)) return;
	try {
		await apiFetch(`/api/courses/${course.id}`, { method: 'DELETE' });
		showToast('Course deleted');
		state.selectedCourseId = null;
		await loadOverview(null);
	} catch (err) {
		showToast(err.message);
	}
}

function openYearModal(courseId, existing = null) {
	const years = state.activeCourse?.academic_years || [];
	const nextNum = existing?.year_number ?? (years.length ? Math.max(...years.map((y) => y.year_number)) + 1 : 1);
	openModal(
		existing ? 'Edit Academic Year' : 'Add Academic Year',
		`
		<form id="yearForm" class="form-grid">
			<div id="yearErr" class="form-error hidden"></div>
			<div class="form-row-2">
				<div class="field">
					<label for="yNum">Year</label>
					<input id="yNum" name="year_number" type="number" min="1" max="8" required value="${nextNum}" />
				</div>
				<div class="field">
					<label for="yLabel">Label</label>
					<input id="yLabel" name="label" required value="${esc(existing?.label || `Year ${nextNum}`)}" />
				</div>
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelYear">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save' : 'Add Year'}</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelYear').addEventListener('click', closeModal);
			const numInput = body.querySelector('#yNum');
			const lblInput = body.querySelector('#yLabel');
			if (!existing) {
				numInput.addEventListener('input', () => {
					if (/^Year \d*$/.test(lblInput.value) || !lblInput.value) {
						lblInput.value = `Year ${numInput.value}`;
					}
				});
			}
			body.querySelector('#yearForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#yearErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				try {
					const res = await apiFetch(existing ? `/api/years/${existing.id}` : '/api/years', {
						method: existing ? 'PATCH' : 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							course_id: courseId,
							year_number: Number(fd.get('year_number')),
							label: fd.get('label')
						})
					});
					state.selectedYearId = res.id;
					closeModal();
					showToast(existing ? 'Year updated' : 'Year added');
					await loadOverview(courseId);
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function confirmDeleteYear(year) {
	if (!confirm(`Delete "${year.label}" and its semesters and units?`)) return;
	try {
		await apiFetch(`/api/years/${year.id}`, { method: 'DELETE' });
		showToast('Year deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openSemesterModal(yearId, existing = null) {
	const yr = (state.activeCourse?.academic_years || []).find((y) => y.id === yearId);
	const sems = yr?.semesters || [];
	const nextNum = existing?.semester_number ?? (sems.length ? Math.max(...sems.map((s) => s.semester_number)) + 1 : 1);
	openModal(
		existing ? 'Edit Semester' : `Add Semester (${yr?.label || ''})`,
		`
		<form id="semForm" class="form-grid">
			<div id="semErr" class="form-error hidden"></div>
			<div class="form-row-2">
				<div class="field">
					<label for="sNum">Semester</label>
					<input id="sNum" name="semester_number" type="number" min="1" max="4" required value="${nextNum}" />
				</div>
				<div class="field">
					<label for="sLabel">Label</label>
					<input id="sLabel" name="label" required value="${esc(existing?.label || `Semester ${nextNum}`)}" />
				</div>
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelSem">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save' : 'Add Semester'}</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelSem').addEventListener('click', closeModal);
			const numInput = body.querySelector('#sNum');
			const lblInput = body.querySelector('#sLabel');
			if (!existing) {
				numInput.addEventListener('input', () => {
					if (/^Semester \d*$/.test(lblInput.value) || !lblInput.value) {
						lblInput.value = `Semester ${numInput.value}`;
					}
				});
			}
			body.querySelector('#semForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#semErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				try {
					const res = await apiFetch(existing ? `/api/semesters/${existing.id}` : '/api/semesters', {
						method: existing ? 'PATCH' : 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							academic_year_id: yearId,
							semester_number: Number(fd.get('semester_number')),
							label: fd.get('label')
						})
					});
					state.selectedYearId = yearId;
					state.selectedSemesterId = res.id;
					closeModal();
					showToast(existing ? 'Semester updated' : 'Semester added');
					await loadOverview(state.selectedCourseId);
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function confirmDeleteSemester(sem) {
	if (!confirm(`Delete "${sem.label}" and all its units?`)) return;
	try {
		await apiFetch(`/api/semesters/${sem.id}`, { method: 'DELETE' });
		showToast('Semester deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openUnitModal(semesterId, existing = null) {
	openModal(
		existing ? `Edit Unit — ${existing.code}` : 'Add Unit',
		`
		<form id="unitForm" class="form-grid">
			<div id="unitErr" class="form-error hidden"></div>
			<div class="form-row-2">
				<div class="field">
					<label for="uCode">Unit Code</label>
					<input id="uCode" name="code" required value="${esc(existing?.code || '')}" placeholder="CSC 211" />
				</div>
				<div class="field">
					<label for="uLec">Lecturer</label>
					<input id="uLec" name="lecturer" required value="${esc(existing?.lecturer || '')}" placeholder="Dr. Amina Ochieng" />
				</div>
			</div>
			<div class="field">
				<label for="uTitle">Unit Title</label>
				<input id="uTitle" name="title" required value="${esc(existing?.title || '')}" placeholder="Data Structures & Algorithms" />
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelUnit">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save Unit' : 'Add Unit'}</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelUnit').addEventListener('click', closeModal);
			body.querySelector('#unitForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#unitErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				try {
					await apiFetch(existing ? `/api/units/${existing.id}` : '/api/units', {
						method: existing ? 'PATCH' : 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							semester_id: semesterId,
							code: fd.get('code'),
							title: fd.get('title'),
							lecturer: fd.get('lecturer')
						})
					});
					closeModal();
					showToast(existing ? 'Unit updated' : 'Unit added');
					await loadOverview(state.selectedCourseId);
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function confirmDeleteUnit(unit) {
	if (!confirm(`Delete "${unit.code} — ${unit.title}" and its tasks?`)) return;
	try {
		await apiFetch(`/api/units/${unit.id}`, { method: 'DELETE' });
		if (state.selectedUnitId === unit.id) state.selectedUnitId = null;
		showToast('Unit deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openAssessmentModal(defaultUnitId = null, existing = null, preset = {}) {
	const sem = getSelectedSemester();
	const units = sem?.units || [];
	if (units.length === 0) {
		showToast('Add a unit to this semester first.');
		return;
	}
	const chosenUnitId = existing?.unit_id || defaultUnitId || units[0].id;
	const chosenType = existing?.type || preset.type || 'assignment';
	const defaultTitle = existing?.title || (preset.titleHint ? `${preset.titleHint}: ` : '');

	openModal(
		existing ? 'Edit Task' : 'Upload CAT, Assignment or Exam',
		`
		<form id="assessForm" class="form-grid">
			<div id="assessErr" class="form-error hidden"></div>
			<div class="field">
				<label for="aUnit">Unit</label>
				<select id="aUnit" name="unit_id" required>
					${units
						.map(
							(u) =>
								`<option value="${u.id}" ${u.id === chosenUnitId ? 'selected' : ''}>${esc(u.code)} — ${esc(u.title)}</option>`
						)
						.join('')}
				</select>
			</div>
			<div class="form-row-2">
				<div class="field">
					<label for="aType">Category</label>
					<select id="aType" name="type" required>
						<option value="assignment" ${chosenType === 'assignment' ? 'selected' : ''}>Assignment</option>
						<option value="cat" ${chosenType === 'cat' ? 'selected' : ''}>CAT</option>
						<option value="exam" ${chosenType === 'exam' ? 'selected' : ''}>End-of-Sem Exam</option>
					</select>
				</div>
				<div class="field">
					<label for="aMode">Mode</label>
					<select id="aMode" name="mode" required>
						<option value="online" ${existing?.mode === 'online' ? 'selected' : ''}>Online</option>
						<option value="takeaway" ${existing?.mode === 'takeaway' ? 'selected' : ''}>Takeaway</option>
						<option value="sit_in" ${existing?.mode === 'sit_in' ? 'selected' : ''}>Sit-In</option>
					</select>
				</div>
			</div>
			<div class="field">
				<label for="aTitle">Title</label>
				<input id="aTitle" name="title" required value="${esc(defaultTitle)}" placeholder="CAT 1: Normalization & SQL Joins" />
			</div>
			<div class="form-row-2">
				<div class="field">
					<label for="aDeadline">Deadline</label>
					<input id="aDeadline" name="deadline" type="datetime-local" required value="${toLocalInputValue(existing?.deadline)}" />
				</div>
				<div class="field">
					<label for="aVenue">Venue or Submission Link</label>
					<input id="aVenue" name="venue_or_link" value="${esc(existing?.venue_or_link || '')}" placeholder="Room or portal link" />
				</div>
			</div>
			<div class="field">
				<label for="aNotes">Instructions</label>
				<textarea id="aNotes" name="instructions" placeholder="Topics, submission notes, or requirements">${esc(existing?.instructions || '')}</textarea>
			</div>
			${
				!isClassRep()
					? `<div class="field">
						<label for="aUploader">Your Name (optional)</label>
						<input id="aUploader" name="uploaded_by_name" />
					</div>`
					: ''
			}
			<div class="field">
				<label for="aFile">Attachment (optional)</label>
				<input id="aFile" name="attachment" type="file" />
				${
					existing?.has_attachment
						? `<span class="field-hint">Attached: <strong>${esc(existing.attachment_name)}</strong></span>
						   <label class="checkbox-row"><input type="checkbox" name="remove_attachment" value="true" /><span>Remove current attachment</span></label>`
						: ''
				}
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelAssess">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save' : 'Upload'}</button>
			</div>
		</form>
		`,
		(body) => {
			body.querySelector('#cancelAssess').addEventListener('click', closeModal);
			body.querySelector('#assessForm').addEventListener('submit', async (e) => {
				e.preventDefault();
				const errBox = body.querySelector('#assessErr');
				errBox.classList.add('hidden');
				const fd = new FormData(e.target);
				const localDt = fd.get('deadline');
				if (localDt) {
					fd.set('deadline', new Date(String(localDt)).toISOString());
				}
				const fileInput = body.querySelector('#aFile');
				if (!fileInput.files || fileInput.files.length === 0) {
					fd.delete('attachment');
				}
				try {
					await apiFetch(existing ? `/api/assessments/${existing.id}` : '/api/assessments', {
						method: existing ? 'PATCH' : 'POST',
						body: fd
					});
					closeModal();
					showToast(existing ? 'Saved' : 'Uploaded');
					await loadOverview(state.selectedCourseId);
				} catch (err) {
					errBox.textContent = err.message;
					errBox.classList.remove('hidden');
				}
			});
		}
	);
}

async function confirmDeleteAssessment(item) {
	if (!confirm(`Delete "${item.title}"?`)) return;
	try {
		await apiFetch(`/api/assessments/${item.id}`, { method: 'DELETE' });
		showToast('Deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openAssessmentDetailModal(a) {
	const info = getDeadlineInfo(a.deadline);
	const isUrl = /^https?:\/\//i.test(a.venue_or_link || '');
	openModal(
		a.title,
		`
		<div class="assessment-badges">
			<span class="badge badge-${a.type}">${TYPE_LABELS[a.type] || a.type}</span>
			<span class="badge badge-${a.mode}">${MODE_LABELS[a.mode] || a.mode}</span>
			<span class="badge ${info.badgeCls}">${esc(info.label)}</span>
		</div>
		<div class="detail-kv">
			<span class="detail-k">Unit</span>
			<span><strong>${esc(a.unit.code)}</strong> — ${esc(a.unit.title)}</span>
			<span class="detail-k">Lecturer</span>
			<span>${esc(a.unit.lecturer)}</span>
			<span class="detail-k">Deadline</span>
			<span>${esc(formatDateTime(a.deadline))}</span>
			${
				a.venue_or_link
					? `<span class="detail-k">${a.mode === 'online' ? 'Link' : 'Venue'}</span>
					   <span>${isUrl ? `<a href="${esc(a.venue_or_link)}" target="_blank" rel="noopener noreferrer">Open submission link</a>` : esc(a.venue_or_link)}</span>`
					: ''
			}
			<span class="detail-k">Posted by</span>
			<span>${esc(a.uploaded_by_name)}</span>
		</div>
		${a.instructions ? `<p class="detail-notes">${esc(a.instructions)}</p>` : ''}
		${
			a.has_attachment
				? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
					<a class="btn btn-primary" href="${esc(a.attachment_url)}" download="${esc(a.attachment_name)}">Download Attachment</a>
					<a class="btn btn-outline" href="${esc(a.attachment_url)}?inline=true" target="_blank" rel="noopener noreferrer">Preview</a>
				</div>`
				: ''
		}
		<div class="modal-actions">
			${
				isClassRep()
					? `<button type="button" class="btn btn-danger" id="detDelBtn">Delete</button>
					   <button type="button" class="btn btn-tonal" id="detEditBtn">Edit</button>`
					: ''
			}
			<button type="button" class="btn btn-outline" id="detCloseBtn">Close</button>
		</div>
		`,
		(body) => {
			body.querySelector('#detCloseBtn').addEventListener('click', closeModal);
			body.querySelector('#detEditBtn')?.addEventListener('click', () => {
				closeModal();
				openAssessmentModal(a.unit_id, a);
			});
			body.querySelector('#detDelBtn')?.addEventListener('click', async () => {
				closeModal();
				await confirmDeleteAssessment(a);
			});
		}
	);
}

/* ================= SHELL EVENTS & BOOT ================= */

function initShellEvents() {
	$('#themeToggleBtn').addEventListener('click', () => {
		const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
		const next = current === 'dark' ? 'light' : 'dark';
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('unitrack_theme', next);
		} catch {}
	});

	$('#quickUploadBtn').addEventListener('click', () => openAssessmentModal(state.selectedUnitId));
	$('#modalCloseBtn').addEventListener('click', closeModal);
	$('#modalBackdrop').addEventListener('click', (e) => {
		if (e.target === e.currentTarget) closeModal();
	});
	window.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') closeModal();
	});

	document.querySelectorAll('.mnav-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const sec = btn.dataset.section;
			if (sec === 'upload') {
				if (canUpload()) {
					openAssessmentModal(state.selectedUnitId);
				} else {
					openLoginModal();
				}
				return;
			}
			document.querySelectorAll('.mnav-btn').forEach((b) => b.classList.remove('active'));
			btn.classList.add('active');
			document.getElementById(`sec-${sec}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		});
	});
}

async function boot() {
	restoreSavedSelection();
	initShellEvents();
	await loadAuth();
	await loadOverview();
}

boot();
