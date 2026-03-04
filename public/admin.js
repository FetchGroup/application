const metricNew = document.getElementById("metric-new");
const metricTalked = document.getElementById("metric-talked");
const metricNotAnswered = document.getElementById("metric-not-answered");
const metricCompleted = document.getElementById("metric-completed");
const sourcesList = document.getElementById("sources-list");
const sourceFilterNote = document.getElementById("source-filter-note");
const leadBoard = document.getElementById("lead-board");
const openColumnModalButton = document.getElementById("open-column-modal-button");
const columnModal = document.getElementById("column-modal");
const columnModalTitle = document.getElementById("column-modal-title");
const columnModalInput = document.getElementById("column-modal-input");
const cancelColumnModalButton = document.getElementById("cancel-column-modal");
const saveColumnModalButton = document.getElementById("save-column-modal");
const deleteModal = document.getElementById("delete-modal");
const cancelDeleteButton = document.getElementById("cancel-delete");
const confirmDeleteButton = document.getElementById("confirm-delete");
const deleteColumnModal = document.getElementById("delete-column-modal");
const cancelDeleteColumnButton = document.getElementById("cancel-delete-column");
const confirmDeleteColumnButton = document.getElementById("confirm-delete-column");
const archivedModal = document.getElementById("archived-modal");
const archivedModalTitle = document.getElementById("archived-modal-title");
const archivedModalContent = document.getElementById("archived-modal-content");
const closeArchivedModalButton = document.getElementById("close-archived-modal");
const restoreArchivedColumnButton = document.getElementById("restore-archived-column");

let leads = [];
let boardColumns = [];
let sources = [];
let draggedLeadId = null;
let pendingDeleteId = null;
let pendingDeleteColumnKey = null;
let columnModalMode = "create";
let editingColumnKey = null;
let openMenuColumnKey = null;
let archivedPreviewColumnKey = null;
let activeSourceFilter = null;
let autoScrollFrame = null;
let autoScrollVelocity = 0;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };

    return entities[character];
  });
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function formatStatus(status) {
  return String(status || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function getColumnByKey(columnKey) {
  return boardColumns.find((column) => column.columnKey === columnKey) || null;
}

function getVisibleLeads() {
  if (!activeSourceFilter) {
    return leads;
  }

  return leads.filter((lead) => (lead.source || "direct") === activeSourceFilter);
}

function getGroupedLeads() {
  const grouped = Object.fromEntries(boardColumns.map((column) => [column.columnKey, []]));
  const visibleLeads = getVisibleLeads();

  visibleLeads.forEach((lead) => {
    const fallbackKey = boardColumns[0]?.columnKey || "new";
    const status = grouped[lead.status] ? lead.status : fallbackKey;
    grouped[status] = grouped[status] || [];
    grouped[status].push(lead);
  });

  return grouped;
}

function getLeadMarkup(lead) {
  return `
    <article class="lead-card" data-id="${lead.id}" draggable="true">
      <div class="lead-card-top">
        <div>
          <h3>${escapeHtml(lead.name)} ${escapeHtml(lead.surname)}</h3>
          <p>${escapeHtml(lead.phone)}</p>
        </div>
        <button class="delete-lead-button" type="button" data-delete-id="${lead.id}">Delete</button>
      </div>
      <p class="lead-description">${escapeHtml(lead.description)}</p>
      <div class="lead-meta">
        <span>${escapeHtml(lead.source || "direct")}</span>
        <span>${escapeHtml(lead.referrer || "-")}</span>
      </div>
      <div class="lead-footer">
        <span>${formatDate(lead.createdAt)}</span>
        <span>${formatStatus(lead.status || "new")}</span>
      </div>
    </article>
  `;
}

function getColumnMarkup(column, items) {
  const menuOpenClass = openMenuColumnKey === column.columnKey ? " column-menu-open" : "";
  const cardsMarkup = items.length ? items.map(getLeadMarkup).join("") : '<div class="empty-dropzone">No leads here.</div>';

  return `
    <section class="lead-column${menuOpenClass}" data-status="${escapeHtml(column.columnKey)}">
      <div class="lead-column-header">
        <div>
          <h2>${escapeHtml(column.name)}</h2>
          <span class="lead-count-inline">${items.length}</span>
        </div>
        <div class="column-menu-wrap">
          <button class="column-settings-button" type="button" data-menu-column="${escapeHtml(column.columnKey)}" aria-label="Column settings">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.24 7.24 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.49-.42h-3.84a.5.5 0 0 0-.49.42l-.36 2.54c-.58.23-1.13.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.7 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94L2.82 14.52a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96c.5.4 1.05.71 1.63.94l.36 2.54a.5.5 0 0 0 .49.42h3.84a.5.5 0 0 0 .49-.42l.36-2.54c.58-.23 1.13-.54 1.63-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z" />
            </svg>
          </button>
          <div class="column-menu">
            <button class="column-menu-item" type="button" data-action="rename" data-column-key="${escapeHtml(column.columnKey)}">Rename</button>
            <button class="column-menu-item" type="button" data-action="archive" data-column-key="${escapeHtml(column.columnKey)}">Archive Column</button>
            <button class="column-menu-item column-menu-item-danger" type="button" data-action="delete" data-column-key="${escapeHtml(column.columnKey)}">Delete Column</button>
          </div>
        </div>
      </div>
      <div class="lead-column-progress">
        <span style="width:${Math.max(12, Math.min(100, items.length * 14))}%"></span>
      </div>
      <div class="lead-column-dropzone" data-status="${escapeHtml(column.columnKey)}">
        ${cardsMarkup}
      </div>
    </section>
  `;
}

function getArchivedRailMarkup(columns, grouped) {
  if (!columns.length) {
    return "";
  }

  return `
    <aside class="archived-rail">
      ${columns
        .map((column) => {
          const count = (grouped[column.columnKey] || []).length;
          return `
            <button class="archived-tab" type="button" data-archived-column="${escapeHtml(column.columnKey)}">
              <span class="archived-tab-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="m7.41 7.84 1.18 1.18L5.61 12l2.98 2.98-1.18 1.18L3.25 12l4.16-4.16Zm9.18 0L20.75 12l-4.16 4.16-1.18-1.18L18.39 12l-2.98-2.98 1.18-1.18Z" />
                </svg>
              </span>
              <span class="archived-tab-label">${escapeHtml(column.name)}</span>
              <strong>${count}</strong>
            </button>
          `;
        })
        .join("")}
    </aside>
  `;
}

function renderBoard() {
  const grouped = getGroupedLeads();
  const activeColumns = boardColumns.filter((column) => !column.archived);
  const archivedColumns = boardColumns.filter((column) => column.archived);
  const activeMarkup = activeColumns.length
    ? activeColumns.map((column) => getColumnMarkup(column, grouped[column.columnKey] || [])).join("")
    : '<div class="empty-dropzone">No active columns.</div>';

  leadBoard.innerHTML = activeMarkup + getArchivedRailMarkup(archivedColumns, grouped);
  attachBoardEvents();
}

function renderSources() {
  sourcesList.innerHTML = "";

  if (!sources.length) {
    sourcesList.innerHTML = '<p class="empty-copy">No traffic yet.</p>';
    sourceFilterNote.classList.add("hidden");
    return;
  }

  sources.forEach((item) => {
    const source = item.source || "direct";
    const card = document.createElement("button");
    card.type = "button";
    card.className = `source-pill${activeSourceFilter === source ? " source-pill-active" : ""}`;
    card.dataset.source = source;
    card.innerHTML = `
      <span>${escapeHtml(source)}</span>
      <strong>${escapeHtml(item.count)}</strong>
    `;
    sourcesList.appendChild(card);
  });

  if (activeSourceFilter) {
    sourceFilterNote.textContent = `Filtering: ${activeSourceFilter}`;
    sourceFilterNote.classList.remove("hidden");
  } else {
    sourceFilterNote.classList.add("hidden");
  }
}

function openDeleteModal(id) {
  pendingDeleteId = id;
  deleteModal.classList.remove("hidden");
}

function closeDeleteModal() {
  pendingDeleteId = null;
  deleteModal.classList.add("hidden");
}

function stopBoardAutoScroll() {
  autoScrollVelocity = 0;
  if (autoScrollFrame) {
    cancelAnimationFrame(autoScrollFrame);
    autoScrollFrame = null;
  }
}

function runBoardAutoScroll() {
  if (!autoScrollVelocity) {
    autoScrollFrame = null;
    return;
  }

  leadBoard.scrollLeft += autoScrollVelocity;
  autoScrollFrame = requestAnimationFrame(runBoardAutoScroll);
}

function updateBoardAutoScroll(clientX) {
  const rect = leadBoard.getBoundingClientRect();
  const edgeThreshold = 120;
  const maxVelocity = 18;

  if (clientX < rect.left + edgeThreshold) {
    const distance = Math.max(0, clientX - rect.left);
    autoScrollVelocity = -Math.ceil(((edgeThreshold - distance) / edgeThreshold) * maxVelocity);
  } else if (clientX > rect.right - edgeThreshold) {
    const distance = Math.max(0, rect.right - clientX);
    autoScrollVelocity = Math.ceil(((edgeThreshold - distance) / edgeThreshold) * maxVelocity);
  } else {
    autoScrollVelocity = 0;
  }

  if (autoScrollVelocity && !autoScrollFrame) {
    autoScrollFrame = requestAnimationFrame(runBoardAutoScroll);
  }

  if (!autoScrollVelocity) {
    stopBoardAutoScroll();
  }
}

function openDeleteColumnModal(columnKey) {
  pendingDeleteColumnKey = columnKey;
  deleteColumnModal.classList.remove("hidden");
}

function closeDeleteColumnModal() {
  pendingDeleteColumnKey = null;
  deleteColumnModal.classList.add("hidden");
}

function openColumnModal(mode, column = null) {
  columnModalMode = mode;
  editingColumnKey = column?.columnKey || null;
  columnModalTitle.textContent = mode === "create" ? "Add Column" : "Rename Column";
  columnModalInput.value = column?.name || "";
  columnModal.classList.remove("hidden");
  window.setTimeout(() => columnModalInput.focus(), 0);
}

function closeColumnModal() {
  columnModal.classList.add("hidden");
  columnModalInput.value = "";
  editingColumnKey = null;
}

function openArchivedModal(columnKey) {
  archivedPreviewColumnKey = columnKey;
  const column = getColumnByKey(columnKey);
  if (!column) {
    return;
  }

  const items = getVisibleLeads().filter((lead) => lead.status === columnKey);
  archivedModalTitle.textContent = column.name;
  archivedModalContent.innerHTML = items.length
    ? items.map(getLeadMarkup).join("")
    : '<div class="empty-dropzone">No leads in this archived column.</div>';
  archivedModal.classList.remove("hidden");
  attachBoardEvents();
}

function closeArchivedModal() {
  archivedPreviewColumnKey = null;
  archivedModal.classList.add("hidden");
}

async function loadDashboard() {
  const [metricsResponse, columnsResponse, submissionsResponse] = await Promise.all([
    fetch("/api/admin/metrics"),
    fetch("/api/admin/columns"),
    fetch("/api/admin/submissions")
  ]);

  if (!metricsResponse.ok || !columnsResponse.ok || !submissionsResponse.ok) {
    throw new Error("Could not load admin data.");
  }

  const metrics = await metricsResponse.json();
  const columnsData = await columnsResponse.json();
  const submissionsData = await submissionsResponse.json();

  metricNew.textContent = metrics.statusCounts?.new || 0;
  metricTalked.textContent = metrics.statusCounts?.talked || 0;
  metricNotAnswered.textContent = metrics.statusCounts?.notAnswered || 0;
  metricCompleted.textContent = metrics.statusCounts?.completed || 0;

  sources = metrics.sources || [];
  boardColumns = columnsData.columns || [];
  leads = submissionsData.submissions || [];

  renderSources();
  renderBoard();
}

async function updateLeadStatus(id, status) {
  const response = await fetch(`/api/admin/submissions/${id}/status`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ status })
  });

  if (!response.ok) {
    throw new Error("Could not update lead.");
  }

  const result = await response.json();
  leads = leads.map((lead) =>
    lead.id === id ? { ...lead, status: result.status, statusUpdatedAt: result.statusUpdatedAt } : lead
  );
  renderBoard();
  await loadDashboard();
}

async function updateColumn(columnKey, payload) {
  const response = await fetch(`/api/admin/columns/${encodeURIComponent(columnKey)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || "Could not update column.");
  }

  await loadDashboard();
  return result.column;
}

async function createColumn(name) {
  const response = await fetch("/api/admin/columns", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ name })
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || "Could not create column.");
  }

  await loadDashboard();
}

async function removeLead(id) {
  const response = await fetch(`/api/admin/submissions/${id}`, {
    method: "DELETE"
  });

  if (!response.ok) {
    throw new Error("Could not delete lead.");
  }

  leads = leads.filter((lead) => lead.id !== id);
  renderBoard();
  await loadDashboard();
}

async function removeColumn(columnKey) {
  const response = await fetch(`/api/admin/columns/${encodeURIComponent(columnKey)}`, {
    method: "DELETE"
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || "Could not delete column.");
  }

  if (archivedPreviewColumnKey === columnKey) {
    closeArchivedModal();
  }

  await loadDashboard();
}

function attachBoardEvents() {
  document.querySelectorAll(".lead-card").forEach((card) => {
    card.addEventListener("dragstart", () => {
      draggedLeadId = Number(card.dataset.id);
      card.classList.add("dragging");
    });

    card.addEventListener("dragend", () => {
      draggedLeadId = null;
      card.classList.remove("dragging");
      stopBoardAutoScroll();
    });
  });

  document.querySelectorAll(".delete-lead-button").forEach((button) => {
    button.addEventListener("click", () => {
      openDeleteModal(Number(button.dataset.deleteId));
    });
  });

  document.querySelectorAll(".column-settings-button").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const columnKey = button.dataset.menuColumn;
      openMenuColumnKey = openMenuColumnKey === columnKey ? null : columnKey;
      renderBoard();
    });
  });

  document.querySelectorAll(".column-menu-item").forEach((button) => {
    button.addEventListener("click", async () => {
      const columnKey = button.dataset.columnKey;
      const action = button.dataset.action;
      const column = getColumnByKey(columnKey);
      openMenuColumnKey = null;

      if (!column) {
        return;
      }

      if (action === "rename") {
        openColumnModal("rename", column);
        return;
      }

      if (action === "archive") {
        try {
          await updateColumn(columnKey, { archived: true });
        } catch (error) {
          window.alert(error.message);
        }
        return;
      }

      if (action === "delete") {
        openDeleteColumnModal(columnKey);
      }
    });
  });

  document.querySelectorAll(".lead-column-dropzone").forEach((dropzone) => {
    dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      dropzone.classList.add("dropzone-active");
      updateBoardAutoScroll(event.clientX);
    });

    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("dropzone-active");
    });

    dropzone.addEventListener("drop", async (event) => {
      event.preventDefault();
      dropzone.classList.remove("dropzone-active");
      stopBoardAutoScroll();

      if (!draggedLeadId) {
        return;
      }

      const nextStatus = dropzone.dataset.status;
      const currentLead = leads.find((lead) => lead.id === draggedLeadId);

      if (!nextStatus || !currentLead || currentLead.status === nextStatus) {
        return;
      }

      try {
        await updateLeadStatus(draggedLeadId, nextStatus);
      } catch (error) {
        window.alert(error.message);
      }
    });
  });

  document.querySelectorAll(".archived-tab").forEach((button) => {
    button.addEventListener("click", () => {
      openArchivedModal(button.dataset.archivedColumn);
    });
  });

  document.querySelectorAll(".source-pill").forEach((button) => {
    button.addEventListener("click", () => {
      const source = button.dataset.source;
      activeSourceFilter = activeSourceFilter === source ? null : source;
      renderSources();
      renderBoard();
    });
  });
}

openColumnModalButton.addEventListener("click", () => {
  openColumnModal("create");
});

leadBoard.addEventListener("dragover", (event) => {
  if (!draggedLeadId) {
    return;
  }

  updateBoardAutoScroll(event.clientX);
});

leadBoard.addEventListener("dragleave", (event) => {
  if (!leadBoard.contains(event.relatedTarget)) {
    stopBoardAutoScroll();
  }
});

cancelColumnModalButton.addEventListener("click", closeColumnModal);
columnModal.addEventListener("click", (event) => {
  if (event.target === columnModal) {
    closeColumnModal();
  }
});

saveColumnModalButton.addEventListener("click", async () => {
  const name = columnModalInput.value.trim();
  if (!name) {
    return;
  }

  saveColumnModalButton.disabled = true;
  try {
    if (columnModalMode === "create") {
      await createColumn(name);
    } else if (editingColumnKey) {
      await updateColumn(editingColumnKey, { name });
    }
    closeColumnModal();
  } catch (error) {
    window.alert(error.message);
  } finally {
    saveColumnModalButton.disabled = false;
  }
});

columnModalInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    saveColumnModalButton.click();
  }
});

cancelDeleteButton.addEventListener("click", closeDeleteModal);
deleteModal.addEventListener("click", (event) => {
  if (event.target === deleteModal) {
    closeDeleteModal();
  }
});

confirmDeleteButton.addEventListener("click", async () => {
  if (!pendingDeleteId) {
    return;
  }

  try {
    await removeLead(pendingDeleteId);
    closeDeleteModal();
  } catch (error) {
    window.alert(error.message);
  }
});

cancelDeleteColumnButton.addEventListener("click", closeDeleteColumnModal);
deleteColumnModal.addEventListener("click", (event) => {
  if (event.target === deleteColumnModal) {
    closeDeleteColumnModal();
  }
});

confirmDeleteColumnButton.addEventListener("click", async () => {
  if (!pendingDeleteColumnKey) {
    return;
  }

  try {
    await removeColumn(pendingDeleteColumnKey);
    closeDeleteColumnModal();
  } catch (error) {
    window.alert(error.message);
  }
});

closeArchivedModalButton.addEventListener("click", closeArchivedModal);
archivedModal.addEventListener("click", (event) => {
  if (event.target === archivedModal) {
    closeArchivedModal();
  }
});

restoreArchivedColumnButton.addEventListener("click", async () => {
  if (!archivedPreviewColumnKey) {
    return;
  }

  try {
    await updateColumn(archivedPreviewColumnKey, { archived: false });
    closeArchivedModal();
  } catch (error) {
    window.alert(error.message);
  }
});

document.addEventListener("click", () => {
  if (openMenuColumnKey) {
    openMenuColumnKey = null;
    renderBoard();
  }
});

loadDashboard().catch(() => {
  leadBoard.innerHTML = '<div class="empty-dropzone">Failed to load leads.</div>';
});
