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
	searchQuery: '',
	sidebarOpen: false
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
	showToast._t = setTimeout(() => el.classList.add('hidden'), 2800);
}

function showBanner(msg) {
	const el = $('#statusBanner');
	if (!msg) {
		el.classList.add('hidden');
		el.innerHTML = '';
		return;
	}
	el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn btn-sm btn-outline" id="bannerRetryBtn">Retry</button>`;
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
		const detail = payload?.detail || res.statusText || 'Request failed';
		throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
	}
	return payload;
}

function formatDateTime(iso) {
	if (!iso) return 'No deadline';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return new Intl.DateTimeFormat('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(d);
}

function toLocalInputValue(iso) {
	const d = iso ? new Date(iso) : new Date(Date.now() + 3 * 86400_000);
	if (Number.isNaN(d.getTime())) return '';
	const pad = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getDeadlineStatus(iso) {
	const d = new Date(iso);
	const diffMs = d.getTime() - Date.now();
	const diffHours = diffMs / 3_600_000;
	if (diffMs < 0) {
		const pastDays = Math.max(1, Math.floor(Math.abs(diffHours) / 24));
		return { label: pastDays > 1 ? `Past (${pastDays}d ago)` : 'Past deadline', cls: 'badge-past', past: true };
	}
	if (diffHours <= 24) {
		const hrs = Math.max(1, Math.round(diffHours));
		return { label: `Due in ${hrs}h`, cls: 'badge-urgent', past: false };
	}
	if (diffHours <= 72) {
		const days = Math.ceil(diffHours / 24);
		return { label: `Due in ${days}d`, cls: 'badge-soon', past: false };
	}
	const days = Math.round(diffHours / 24);
	return { label: `In ${days} days`, cls: 'badge-ok', past: false };
}

function formatBytes(bytes) {
	if (!bytes) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
		// Default to the first year that has units (so populated demo semester opens immediately)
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
	} catch (err) {
		showBanner(`Could not load course data: ${err.message}`);
	}
}

/* ================= MODAL ENGINE ================= */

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

/* ================= RENDERING ================= */

function renderTopbar() {
	const courseWrap = $('#topbarCourseWrap');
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
		`;
		$('#topCourseSelect')?.addEventListener('change', (e) => {
			state.selectedUnitId = null;
			state.selectedYearId = null;
			state.selectedSemesterId = null;
			loadOverview(Number(e.target.value));
		});
	} else {
		courseWrap.innerHTML = '';
	}

	const quickUploadBtn = $('#quickUploadBtn');
	const hasUnits = (getSelectedSemester()?.units || []).length > 0;
	if (canUpload() && hasUnits) {
		quickUploadBtn.classList.remove('hidden');
	} else {
		quickUploadBtn.classList.add('hidden');
	}

	const mobileUploadLabel = $('#mobileUploadNavLabel');
	if (mobileUploadLabel) {
		mobileUploadLabel.textContent = canUpload() ? 'Upload' : 'Rep Login';
	}

	const authEl = $('#authControls');
	if (isClassRep()) {
		authEl.innerHTML = `
			<button type="button" id="manageAccountsBtn" class="rep-pill" title="Manage Class-Rep Accounts">
				<span>${esc(state.user.username)}</span>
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
		authEl.innerHTML = `<button type="button" id="loginBtn" class="btn btn-sm btn-outline">Class Rep Login</button>`;
		$('#loginBtn')?.addEventListener('click', openLoginModal);
	}
}

function renderSidebar() {
	const el = $('#sidebarContent');
	const course = state.activeCourse;
	const rep = isClassRep();

	if (!course) {
		el.innerHTML = `
			<div class="sidebar-section-head">
				<span class="sidebar-label">Courses</span>
				${rep ? `<button type="button" class="btn btn-sm btn-primary" id="sbAddCourseBtn">+ Course</button>` : ''}
			</div>
			<p class="field-hint" style="padding: 0 6px;">No courses created yet.</p>
		`;
		$('#sbAddCourseBtn')?.addEventListener('click', () => openCourseModal());
		return;
	}

	const years = course.academic_years || [];
	el.innerHTML = `
		<div>
			<div class="sidebar-section-head" style="margin-bottom: 8px;">
				<span class="sidebar-label">Course</span>
				${
					rep
						? `<div class="inline-crud">
							<button type="button" class="icon-btn icon-btn-sm" id="sbAddCourseBtn" title="Add course" aria-label="Add course">+</button>
							<button type="button" class="icon-btn icon-btn-sm" id="sbEditCourseBtn" title="Edit course" aria-label="Edit course">✎</button>
							<button type="button" class="icon-btn icon-btn-sm" id="sbDeleteCourseBtn" title="Delete course" aria-label="Delete course">×</button>
						</div>`
						: ''
				}
			</div>
			<select id="sbCourseSelect" class="course-select" style="width:100%;max-width:none;" aria-label="Course">
				${state.courses
					.map(
						(c) =>
							`<option value="${c.id}" ${c.id === course.id ? 'selected' : ''}>${esc(c.code)} — ${esc(c.name)}</option>`
					)
					.join('')}
			</select>
		</div>

		<div>
			<div class="sidebar-section-head" style="margin-bottom: 8px;">
				<span class="sidebar-label">Academic Years</span>
				${rep ? `<button type="button" class="btn btn-sm btn-tonal" id="sbAddYearBtn">+ Year</button>` : ''}
			</div>

			${
				years.length === 0
					? `<p class="field-hint" style="padding: 0 6px;">No academic years yet.</p>`
					: years
							.map((y) => {
								const sems = y.semesters || [];
								return `
									<div class="year-group">
										<div class="year-row">
											<button type="button" class="year-title-btn" data-select-year="${y.id}">${esc(y.label)}</button>
											${
												rep
													? `<div class="inline-crud">
														<button type="button" class="icon-btn icon-btn-sm" data-add-sem="${y.id}" title="Add semester to ${esc(y.label)}" aria-label="Add semester">+</button>
														<button type="button" class="icon-btn icon-btn-sm" data-edit-year="${y.id}" title="Edit ${esc(y.label)}" aria-label="Edit academic year">✎</button>
														<button type="button" class="icon-btn icon-btn-sm" data-del-year="${y.id}" title="Delete ${esc(y.label)}" aria-label="Delete academic year">×</button>
													</div>`
													: ''
											}
										</div>
										<ul class="sem-list">
											${
												sems.length === 0
													? `<li class="field-hint" style="padding: 4px 12px;">No semesters</li>`
													: sems
															.map((s) => {
																const isActive = s.id === state.selectedSemesterId;
																const unitCount = (s.units || []).length;
																return `
																	<li class="sem-item">
																		<button type="button" class="sem-btn ${isActive ? 'active' : ''}" data-select-sem="${s.id}" data-parent-year="${y.id}" aria-current="${isActive ? 'page' : 'false'}">
																			<span>${esc(s.label)}</span>
																			<span class="sem-count">${unitCount} ${unitCount === 1 ? 'unit' : 'units'}</span>
																		</button>
																		${
																			rep
																				? `<div class="inline-crud">
																					<button type="button" class="icon-btn icon-btn-sm" data-edit-sem="${s.id}" title="Edit semester" aria-label="Edit semester">✎</button>
																					<button type="button" class="icon-btn icon-btn-sm" data-del-sem="${s.id}" title="Delete semester" aria-label="Delete semester">×</button>
																				</div>`
																				: ''
																		}
																	</li>
																`;
															})
															.join('')
											}
										</ul>
									</div>
								`;
							})
							.join('')
			}
		</div>
	`;

	$('#sbCourseSelect')?.addEventListener('change', (e) => {
		state.selectedUnitId = null;
		state.selectedYearId = null;
		state.selectedSemesterId = null;
		loadOverview(Number(e.target.value));
	});
	$('#sbAddCourseBtn')?.addEventListener('click', () => openCourseModal());
	$('#sbEditCourseBtn')?.addEventListener('click', () => openCourseModal(course));
	$('#sbDeleteCourseBtn')?.addEventListener('click', () => confirmDeleteCourse(course));
	$('#sbAddYearBtn')?.addEventListener('click', () => openYearModal(course.id));

	el.querySelectorAll('[data-select-year]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const yid = Number(btn.dataset.selectYear);
			state.selectedYearId = yid;
			const yr = years.find((y) => y.id === yid);
			state.selectedSemesterId = yr?.semesters?.[0]?.id ?? null;
			state.selectedUnitId = null;
			setSidebarOpen(false);
			renderAll();
		});
	});

	el.querySelectorAll('[data-select-sem]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.selectedYearId = Number(btn.dataset.parentYear);
			state.selectedSemesterId = Number(btn.dataset.selectSem);
			state.selectedUnitId = null;
			setSidebarOpen(false);
			renderAll();
		});
	});

	el.querySelectorAll('[data-add-sem]').forEach((btn) => {
		btn.addEventListener('click', () => openSemesterModal(Number(btn.dataset.addSem)));
	});
	el.querySelectorAll('[data-edit-year]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const y = years.find((item) => item.id === Number(btn.dataset.editYear));
			if (y) openYearModal(course.id, y);
		});
	});
	el.querySelectorAll('[data-del-year]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const y = years.find((item) => item.id === Number(btn.dataset.delYear));
			if (y) confirmDeleteYear(y);
		});
	});
	el.querySelectorAll('[data-edit-sem]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const sid = Number(btn.dataset.editSem);
			for (const y of years) {
				const s = (y.semesters || []).find((item) => item.id === sid);
				if (s) {
					openSemesterModal(y.id, s);
					break;
				}
			}
		});
	});
	el.querySelectorAll('[data-del-sem]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const sid = Number(btn.dataset.delSem);
			for (const y of years) {
				const s = (y.semesters || []).find((item) => item.id === sid);
				if (s) {
					confirmDeleteSemester(s);
					break;
				}
			}
		});
	});
}

function renderMain() {
	const root = $('#mainView');
	const course = state.activeCourse;
	const rep = isClassRep();

	if (!course) {
		root.innerHTML = `
			<div class="empty-state">
				<h2>Welcome to UniTrack</h2>
				<p>No courses have been created yet.</p>
				${
					rep
						? `<button type="button" class="btn btn-primary" id="emptyCreateCourse">Create First Course</button>`
						: `<button type="button" class="btn btn-primary" id="emptyLoginBtn">Sign in as Class Rep</button>`
				}
			</div>
		`;
		$('#emptyCreateCourse')?.addEventListener('click', () => openCourseModal());
		$('#emptyLoginBtn')?.addEventListener('click', openLoginModal);
		return;
	}

	const year = getSelectedYear();
	const sem = getSelectedSemester();
	const units = sem?.units || [];

	// Flatten assessments in the active semester with unit metadata attached
	const allAssessments = [];
	for (const u of units) {
		for (const a of u.assessments || []) {
			allAssessments.push({ ...a, unit: u });
		}
	}
	allAssessments.sort((a, b) => new Date(a.deadline) - new Date(b.deadline));

	const upcoming = allAssessments.filter((a) => new Date(a.deadline).getTime() >= Date.now());
	const catsCount = allAssessments.filter((a) => a.type === 'cat').length;
	const assignmentsCount = allAssessments.filter((a) => a.type === 'assignment').length;
	const examsCount = allAssessments.filter((a) => a.type === 'exam').length;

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
	const years = course.academic_years || [];

	root.innerHTML = `
		<!-- Course & Period Header -->
		<section class="course-header">
			<div>
				<p class="course-kicker">${esc(course.code)}${course.institution ? ` · ${esc(course.institution)}` : ''}</p>
				<h1>${esc(course.name)}</h1>
				<p class="course-desc">
					${year && sem ? `${esc(year.label)} · ${esc(sem.label)}` : 'Select or create an academic year and semester'}
					${course.description ? ` — ${esc(course.description)}` : ''}
				</p>
			</div>
			<div class="header-actions">
				${
					canUpload() && units.length > 0
						? `<button type="button" class="btn btn-primary" id="heroUploadBtn">+ Upload CAT / Assignment</button>`
						: ''
				}
				${rep && sem ? `<button type="button" class="btn btn-tonal" id="heroAddUnitBtn">+ Add Unit</button>` : ''}
				${rep && !year ? `<button type="button" class="btn btn-primary" id="heroAddYearBtn">+ Add Year</button>` : ''}
				${rep && year && !sem ? `<button type="button" class="btn btn-primary" id="heroAddSemBtn">+ Add Semester</button>` : ''}
			</div>
		</section>

		<!-- Mobile Year/Semester Selectors -->
		${
			years.length > 0
				? `<div class="mobile-period-bar">
					<select id="mobileYearSelect" aria-label="Academic year">
						${years.map((y) => `<option value="${y.id}" ${y.id === year?.id ? 'selected' : ''}>${esc(y.label)}</option>`).join('')}
					</select>
					${
						year && (year.semesters || []).length > 0
							? `<select id="mobileSemSelect" aria-label="Semester">
								${year.semesters.map((s) => `<option value="${s.id}" ${s.id === sem?.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
							</select>`
							: ''
					}
				</div>`
				: ''
		}

		<!-- Summary Stats -->
		<section class="stats-strip" aria-label="Semester overview">
			<div class="stat-item">
				<div class="stat-val">${units.length}</div>
				<div class="stat-label">Units in semester</div>
			</div>
			<div class="stat-item">
				<div class="stat-val">${assignmentsCount}</div>
				<div class="stat-label">Assignments</div>
			</div>
			<div class="stat-item">
				<div class="stat-val">${catsCount}</div>
				<div class="stat-label">CATs</div>
			</div>
			<div class="stat-item">
				<div class="stat-val">${examsCount}</div>
				<div class="stat-label">Exams</div>
			</div>
		</section>

		<!-- Upcoming Deadlines -->
		<section class="section-block" id="sec-deadlines">
			<div class="section-head">
				<div>
					<h2>Upcoming Deadlines</h2>
					<span class="section-sub">${upcoming.length} upcoming in ${sem ? esc(sem.label) : 'semester'}</span>
				</div>
			</div>
			${
				upcoming.length === 0
					? `<div class="empty-state">No upcoming deadlines scheduled for this semester.</div>`
					: `<div class="deadlines-grid">
						${upcoming
							.slice(0, 6)
							.map((a) => {
								const dl = getDeadlineStatus(a.deadline);
								return `
									<button type="button" class="deadline-card" data-open-assessment="${a.id}">
										<div class="deadline-top">
											<span class="badge badge-${a.type}">${TYPE_LABELS[a.type] || a.type}</span>
											<span class="badge ${dl.cls}">${esc(dl.label)}</span>
										</div>
										<div class="deadline-title">${esc(a.title)}</div>
										<div class="deadline-meta">
											<span><strong>${esc(a.unit.code)}</strong> · ${MODE_LABELS[a.mode] || a.mode}</span>
											<span>${esc(formatDateTime(a.deadline))}</span>
										</div>
									</button>
								`;
							})
							.join('')}
					</div>`
			}
		</section>

		<!-- Semester Units -->
		<section class="section-block" id="sec-units">
			<div class="section-head">
				<div>
					<h2>Units (${units.length})</h2>
					<span class="section-sub">Click a unit to filter its assignments, CATs, and exams</span>
				</div>
				<div class="header-actions">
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
					: `<div class="units-grid">
						${units
							.map((u) => {
								const uAssess = u.assessments || [];
								const uAssn = uAssess.filter((x) => x.type === 'assignment').length;
								const uCats = uAssess.filter((x) => x.type === 'cat').length;
								const uExams = uAssess.filter((x) => x.type === 'exam').length;
								const isSel = u.id === state.selectedUnitId;
								return `
									<article class="unit-card ${isSel ? 'selected' : ''}">
										<div class="unit-card-head">
											<span class="unit-code">${esc(u.code)}</span>
											${
												rep
													? `<div class="inline-crud">
														<button type="button" class="icon-btn icon-btn-sm" data-upload-for-unit="${u.id}" title="Upload CAT/Assignment for ${esc(u.code)}" aria-label="Upload for ${esc(u.code)}">+</button>
														<button type="button" class="icon-btn icon-btn-sm" data-edit-unit="${u.id}" title="Edit ${esc(u.code)}" aria-label="Edit unit">✎</button>
														<button type="button" class="icon-btn icon-btn-sm" data-del-unit="${u.id}" title="Delete ${esc(u.code)}" aria-label="Delete unit">×</button>
													</div>`
													: ''
											}
										</div>
										<button type="button" class="unit-title-btn" data-filter-unit="${u.id}">${esc(u.title)}</button>
										<p class="unit-lec">Lec: ${esc(u.lecturer)}</p>
										<div class="unit-counts">
											<span>${uAssn} ${uAssn === 1 ? 'Assignment' : 'Assignments'}</span>
											<span>·</span>
											<span>${uCats} ${uCats === 1 ? 'CAT' : 'CATs'}</span>
											<span>·</span>
											<span>${uExams} ${uExams === 1 ? 'Exam' : 'Exams'}</span>
										</div>
									</article>
								`;
							})
							.join('')}
					</div>`
			}
		</section>

		<!-- Assignments, CATs & Exams Board -->
		<section class="section-block" id="sec-assessments">
			<div class="section-head">
				<div>
					<h2>
						${selectedUnit ? `${esc(selectedUnit.code)} — ${esc(selectedUnit.title)}` : 'Assignments, CATs & Exams'}
					</h2>
					<span class="section-sub">Showing ${filteredAssessments.length} of ${allAssessments.length} items</span>
				</div>
				${
					canUpload() && units.length > 0
						? `<button type="button" class="btn btn-sm btn-primary" id="secUploadBtn">+ Upload Assessment</button>`
						: ''
				}
			</div>

			<div class="filter-bar">
				<input
					type="search"
					id="assessmentSearch"
					class="search-input"
					placeholder="Search title, unit, lecturer..."
					value="${esc(state.searchQuery)}"
					aria-label="Search assessments"
				/>

				<div class="chip-row" role="group" aria-label="Filter by assessment type">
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
					? `<div class="empty-state">No assessments match your current filters.</div>`
					: `<div class="assessments-list">
						${filteredAssessments
							.map((a) => {
								const dl = getDeadlineStatus(a.deadline);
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
												${a.venue_or_link ? `${esc(a.venue_or_link)} · ` : ''}${a.instructions ? esc(a.instructions.slice(0, 110)) + (a.instructions.length > 110 ? '…' : '') : 'Tap to view details'}
											</p>
										</div>

										<div class="assessment-deadline-col">
											<span class="deadline-exact">${esc(formatDateTime(a.deadline))}</span>
											<span class="badge ${dl.cls}">${esc(dl.label)}</span>
										</div>

										<div class="assessment-actions">
											${
												a.has_attachment
													? `<a class="btn btn-sm btn-tonal" href="${esc(a.attachment_url)}" download="${esc(a.attachment_name)}" title="Download ${esc(a.attachment_name)}">File (${formatBytes(a.attachment_size)})</a>`
													: ''
											}
											<button type="button" class="btn btn-sm btn-outline" data-open-assessment="${a.id}">View</button>
											${
												rep
													? `<button type="button" class="icon-btn icon-btn-sm" data-edit-assessment="${a.id}" title="Edit assessment" aria-label="Edit assessment">✎</button>
													   <button type="button" class="icon-btn icon-btn-sm" data-del-assessment="${a.id}" title="Delete assessment" aria-label="Delete assessment">×</button>`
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

	// Wire event handlers
	$('#heroUploadBtn')?.addEventListener('click', () => openAssessmentModal(state.selectedUnitId));
	$('#secUploadBtn')?.addEventListener('click', () => openAssessmentModal(state.selectedUnitId));
	$('#heroAddUnitBtn')?.addEventListener('click', () => sem && openUnitModal(sem.id));
	$('#secAddUnitBtn')?.addEventListener('click', () => sem && openUnitModal(sem.id));
	$('#heroAddYearBtn')?.addEventListener('click', () => openYearModal(course.id));
	$('#heroAddSemBtn')?.addEventListener('click', () => year && openSemesterModal(year.id));
	$('#clearUnitFilterBtn')?.addEventListener('click', () => {
		state.selectedUnitId = null;
		renderMain();
	});

	$('#mobileYearSelect')?.addEventListener('change', (e) => {
		state.selectedYearId = Number(e.target.value);
		const yr = getSelectedYear();
		state.selectedSemesterId = yr?.semesters?.[0]?.id ?? null;
		state.selectedUnitId = null;
		renderAll();
	});
	$('#mobileSemSelect')?.addEventListener('change', (e) => {
		state.selectedSemesterId = Number(e.target.value);
		state.selectedUnitId = null;
		renderAll();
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
	renderSidebar();
	renderMain();
}

/* ================= AUTH & ACCOUNTS MODALS ================= */

function openLoginModal() {
	openModal(
		'Class Rep Sign In',
		`
		<p class="field-hint" style="margin:0;">Students can browse and download everything without an account. Sign in with a class-rep account to add or edit years, semesters, units, CATs, and assignments.</p>
		<form id="loginForm" class="form-grid">
			<div id="loginErr" class="form-error hidden"></div>
			<div class="field">
				<label for="loginIdent">Username or Email</label>
				<input id="loginIdent" name="identifier" required autocomplete="username" placeholder="classrep" />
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
	openModal('Class-Rep Accounts', `<p class="field-hint">Loading accounts...</p>`);
	try {
		const users = await apiFetch('/api/auth/users');
		openModal(
			'Class-Rep Accounts',
			`
			<div class="users-table">
				${users
					.map(
						(u) => `
						<div class="user-row">
							<div class="user-row-meta">
								<strong>${esc(u.full_name)}</strong>
								<span>@${esc(u.username)} · ${esc(u.email)} · ${esc(u.role)}</span>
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
			<h3 style="font-size:0.96rem;margin-top:6px;">Create Class-Rep Account</h3>
			<form id="createUserForm" class="form-grid">
				<div id="userErr" class="form-error hidden"></div>
				<div class="form-row-2">
					<div class="field">
						<label for="uUsername">Username</label>
						<input id="uUsername" name="username" required minlength="3" placeholder="e.g. bbit_rep" />
					</div>
					<div class="field">
						<label for="uFullName">Full Name</label>
						<input id="uFullName" name="full_name" required placeholder="e.g. Brian Otieno" />
					</div>
				</div>
				<div class="form-row-2">
					<div class="field">
						<label for="uEmail">Email</label>
						<input id="uEmail" name="email" type="email" required placeholder="rep@university.ac.ke" />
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
						showToast('Class-rep account created');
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
					<label for="cCode">Course Code</label>
					<input id="cCode" name="code" required value="${esc(existing?.code || '')}" placeholder="e.g. BSCS" />
				</div>
				<div class="field">
					<label for="cInst">Department / School</label>
					<input id="cInst" name="institution" value="${esc(existing?.institution || '')}" placeholder="School of Computing" />
				</div>
			</div>
			<div class="field">
				<label for="cName">Course Name</label>
				<input id="cName" name="name" required value="${esc(existing?.name || '')}" placeholder="BSc. Computer Science" />
			</div>
			<div class="field">
				<label for="cDesc">Description</label>
				<textarea id="cDesc" name="description" placeholder="Optional course notes">${esc(existing?.description || '')}</textarea>
			</div>
			<label class="checkbox-row">
				<input type="checkbox" name="allow_student_uploads" ${existing?.allow_student_uploads ? 'checked' : ''} />
				<span>Allow students to upload CATs/assignments without signing in</span>
			</label>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelCourse">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Create Course'}</button>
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
				const payload = {
					code: fd.get('code'),
					name: fd.get('name'),
					institution: fd.get('institution'),
					description: fd.get('description'),
					allow_student_uploads: fd.get('allow_student_uploads') === 'on'
				};
				try {
					const res = await apiFetch(existing ? `/api/courses/${existing.id}` : '/api/courses', {
						method: existing ? 'PATCH' : 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify(payload)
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
	if (!confirm(`Delete "${course.code} — ${course.name}" and all its years, semesters, units, and assessments?`)) return;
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
					<label for="yNum">Year Number (1–4+)</label>
					<input id="yNum" name="year_number" type="number" min="1" max="8" required value="${nextNum}" />
				</div>
				<div class="field">
					<label for="yLabel">Label</label>
					<input id="yLabel" name="label" required value="${esc(existing?.label || `Year ${nextNum}`)}" placeholder="Year 1" />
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
					showToast(existing ? 'Academic year updated' : 'Academic year added');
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
	if (!confirm(`Delete "${year.label}" and all its semesters, units, and assessments?`)) return;
	try {
		await apiFetch(`/api/years/${year.id}`, { method: 'DELETE' });
		showToast('Academic year deleted');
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
					<label for="sNum">Semester Number (1–3)</label>
					<input id="sNum" name="semester_number" type="number" min="1" max="4" required value="${nextNum}" />
				</div>
				<div class="field">
					<label for="sLabel">Label</label>
					<input id="sLabel" name="label" required value="${esc(existing?.label || `Semester ${nextNum}`)}" placeholder="Semester 1" />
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
	if (!confirm(`Delete "${sem.label}" and all its units and assessments?`)) return;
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
					<input id="uCode" name="code" required value="${esc(existing?.code || '')}" placeholder="e.g. CSC 211" />
				</div>
				<div class="field">
					<label for="uLec">Lecturer</label>
					<input id="uLec" name="lecturer" required value="${esc(existing?.lecturer || '')}" placeholder="e.g. Dr. Amina Ochieng" />
				</div>
			</div>
			<div class="field">
				<label for="uTitle">Unit Title</label>
				<input id="uTitle" name="title" required value="${esc(existing?.title || '')}" placeholder="e.g. Data Structures & Algorithms" />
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
	if (!confirm(`Delete unit "${unit.code} — ${unit.title}" and all its assessments?`)) return;
	try {
		await apiFetch(`/api/units/${unit.id}`, { method: 'DELETE' });
		if (state.selectedUnitId === unit.id) state.selectedUnitId = null;
		showToast('Unit deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openAssessmentModal(defaultUnitId = null, existing = null) {
	const sem = getSelectedSemester();
	const units = sem?.units || [];
	if (units.length === 0) {
		showToast('Add a unit to this semester first.');
		return;
	}
	const chosenUnitId = existing?.unit_id || defaultUnitId || units[0].id;

	openModal(
		existing ? 'Edit Assessment' : 'Upload CAT, Assignment or Exam',
		`
		<form id="assessForm" class="form-grid">
			<div id="assessErr" class="form-error hidden"></div>
			<div class="field">
				<label for="aUnit">Unit</label>
				<select id="aUnit" name="unit_id" required>
					${units
						.map(
							(u) =>
								`<option value="${u.id}" ${u.id === chosenUnitId ? 'selected' : ''}>${esc(u.code)} — ${esc(u.title)} (${esc(u.lecturer)})</option>`
						)
						.join('')}
				</select>
			</div>
			<div class="form-row-2">
				<div class="field">
					<label for="aType">Type</label>
					<select id="aType" name="type" required>
						<option value="assignment" ${existing?.type === 'assignment' ? 'selected' : ''}>Assignment</option>
						<option value="cat" ${existing?.type === 'cat' ? 'selected' : ''}>CAT</option>
						<option value="exam" ${existing?.type === 'exam' ? 'selected' : ''}>End-of-Sem Exam</option>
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
				<input id="aTitle" name="title" required value="${esc(existing?.title || '')}" placeholder="e.g. CAT 1: Normalization & SQL Joins" />
			</div>
			<div class="form-row-2">
				<div class="field">
					<label for="aDeadline">Deadline (Date & Time)</label>
					<input id="aDeadline" name="deadline" type="datetime-local" required value="${toLocalInputValue(existing?.deadline)}" />
				</div>
				<div class="field">
					<label for="aVenue">Venue / Submission Link</label>
					<input id="aVenue" name="venue_or_link" value="${esc(existing?.venue_or_link || '')}" placeholder="LT 2 or LMS link" />
				</div>
			</div>
			<div class="field">
				<label for="aNotes">Instructions / Notes</label>
				<textarea id="aNotes" name="instructions" placeholder="Topics covered, submission rules, materials allowed...">${esc(existing?.instructions || '')}</textarea>
			</div>
			${
				!isClassRep()
					? `<div class="field">
						<label for="aUploader">Your Name (optional)</label>
						<input id="aUploader" name="uploaded_by_name" placeholder="Student name" />
					</div>`
					: ''
			}
			<div class="field">
				<label for="aFile">Attachment (PDF, DOCX, Image, ZIP — max 15 MB)</label>
				<input id="aFile" name="attachment" type="file" />
				${
					existing?.has_attachment
						? `<span class="field-hint">Current file: <strong>${esc(existing.attachment_name)}</strong> (${formatBytes(existing.attachment_size)})</span>
						   <label class="checkbox-row"><input type="checkbox" name="remove_attachment" value="true" /><span>Remove existing attachment</span></label>`
						: ''
				}
			</div>
			<div class="modal-actions">
				<button type="button" class="btn btn-outline" id="cancelAssess">Cancel</button>
				<button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Upload Assessment'}</button>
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
					showToast(existing ? 'Assessment updated' : 'Assessment uploaded');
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
		showToast('Assessment deleted');
		await loadOverview(state.selectedCourseId);
	} catch (err) {
		showToast(err.message);
	}
}

function openAssessmentDetailModal(a) {
	const dl = getDeadlineStatus(a.deadline);
	const isUrl = /^https?:\/\//i.test(a.venue_or_link || '');
	openModal(
		a.title,
		`
		<div class="assessment-badges">
			<span class="badge badge-${a.type}">${TYPE_LABELS[a.type] || a.type}</span>
			<span class="badge badge-${a.mode}">${MODE_LABELS[a.mode] || a.mode}</span>
			<span class="badge ${dl.cls}">${esc(dl.label)}</span>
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
					? `<span class="detail-k">${a.mode === 'online' ? 'Link / Portal' : 'Venue'}</span>
					   <span>${isUrl ? `<a href="${esc(a.venue_or_link)}" target="_blank" rel="noopener noreferrer">${esc(a.venue_or_link)}</a>` : esc(a.venue_or_link)}</span>`
					: ''
			}
			<span class="detail-k">Uploaded by</span>
			<span>${esc(a.uploaded_by_name)}</span>
		</div>
		${a.instructions ? `<p class="detail-notes">${esc(a.instructions)}</p>` : ''}
		${
			a.has_attachment
				? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
					<a class="btn btn-primary" href="${esc(a.attachment_url)}" download="${esc(a.attachment_name)}">Download ${esc(a.attachment_name)} (${formatBytes(a.attachment_size)})</a>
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

/* ================= SHELL EVENTS & BOOTSTRAP ================= */

function setSidebarOpen(open) {
	state.sidebarOpen = open;
	$('#sidebar').classList.toggle('open', open);
	$('#sidebarScrim').classList.toggle('hidden', !open);
}

function initShellEvents() {
	$('#themeToggleBtn').addEventListener('click', () => {
		const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
		const next = current === 'dark' ? 'light' : 'dark';
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('unitrack_theme', next);
		} catch {}
	});

	$('#menuToggleBtn').addEventListener('click', () => setSidebarOpen(!state.sidebarOpen));
	$('#sidebarScrim').addEventListener('click', () => setSidebarOpen(false));
	$('#quickUploadBtn').addEventListener('click', () => openAssessmentModal(state.selectedUnitId));

	$('#modalCloseBtn').addEventListener('click', closeModal);
	$('#modalBackdrop').addEventListener('click', (e) => {
		if (e.target === e.currentTarget) closeModal();
	});
	window.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			closeModal();
			setSidebarOpen(false);
		}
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
			const target = document.getElementById(`sec-${sec}`);
			target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		});
	});
}

async function boot() {
	initShellEvents();
	await loadAuth();
	await loadOverview();
}

boot();
