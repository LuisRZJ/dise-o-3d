import { MATERIAL_PRESETS, SHAPE_PRESETS, SHAPE_TYPES } from '../core/VoxelStore.js';
import { TOOL_METADATA } from '../tools/ToolController.js';
import { AIProviderService, openRouterChatModelError } from '../ai/AIProviderService.js';
import { describeChatFile, readChatFile, MAX_CHAT_FILES, MAX_CHAT_FILE_BYTES } from '../ai/ChatAttachments.mjs';
import { GEMINI_MODELS } from '../ai/ModelCatalog.mjs';
import { AIAgentController } from '../ai/AIAgentController.js';
import { MarkdownRenderer } from './MarkdownRenderer.js';
import { VS1Codec } from '../io/VS1Codec.js';
import { GitHubSyncService } from '../io/GitHubSyncService.js';

export class UIManager {
  constructor(store, sceneManager, meshBuilder, toolController, storageManager, playerController = null) {
    this.store = store;
    this.sceneManager = sceneManager;
    this.meshBuilder = meshBuilder;
    this.toolController = toolController;
    this.storageManager = storageManager;
    this.playerController = playerController;

    this.renamingProjectId = null;
    this.confirmCallbacks = null;
    this._previousTool = 'attach';
    this._modalActiveProvider = 'google';
    this.editingTurnState = null;

    this.aiProviderService = new AIProviderService();
    this.aiAgentController = new AIAgentController(
      this.store,
      this.sceneManager,
      this.meshBuilder,
      this.storageManager,
      this.aiProviderService
    );

    this.githubSyncService = new GitHubSyncService(
      this.storageManager,
      this.aiProviderService,
      this.sceneManager,
      (msg) => this.showToast(msg)
    );
    this.storageManager.syncService = this.githubSyncService;

    this.initDOMRefs();
    this.renderPalette();
    this.bindConfirmModal();
    this.bindTopBar();
    this.bindGitHubSync();
    this.bindPlayMode();
    this.bindToolDock();
    this.bindSelectionPanel();
    this.bindShapeAndAnchorPanel();
    this.bindInspector();
    this.bindSceneControls();
    this.bindStoreEvents();
    this.bindKeyboardShortcuts();
    this.bindHelpModal();
    this.bindPanelCollapseTabs();
    this.bindDragAndDrop();
    this.bindAIAgentUI();
    this.bindAISettingsModal();

    // Conectar cambios de estado de proyectos
    this.storageManager.onStateChange = (state) => {
      this.syncProjectUI(state);
    };

    // Sincronizar estado inicial
    this.syncBrushUI(this.store.activeBrush);
    this.syncPieceConfigUI(this.store.activePieceConfig);
    this.updateVoxelCount(this.store.voxels.size);
    this.updateAIModelPill();
    this.boxPlanePanel?.classList.add('hidden');
  }

  initDOMRefs() {
    this.projectNameInput = document.getElementById('project-name');
    this.btnProjects = document.getElementById('btn-projects');
    this.projectsCountBadge = document.getElementById('projects-count-badge');
    this.projectsMenu = document.getElementById('projects-menu');
    this.projectsMenuSubtitle = document.getElementById('projects-menu-subtitle');
    this.projectsList = document.getElementById('projects-list');
    this.btnNewBlankProject = document.getElementById('btn-new-blank-project');
    this.btnClearActiveCanvas = document.getElementById('btn-clear-active-canvas');

    this.projectDirtyBadge = document.getElementById('project-dirty-badge');
    this.projectStatusText = document.getElementById('project-status-text');
    this.btnSaveProject = document.getElementById('btn-save-project');

    this.confirmModal = document.getElementById('project-confirm-modal');
    this.confirmModalBadge = document.getElementById('confirm-modal-badge');
    this.confirmModalTitle = document.getElementById('confirm-modal-title');
    this.confirmModalMessage = document.getElementById('confirm-modal-message');
    this.btnCloseConfirmModal = document.getElementById('btn-close-confirm-modal');
    this.btnConfirmCancel = document.getElementById('btn-confirm-cancel');
    this.btnConfirmSecondary = document.getElementById('btn-confirm-secondary');
    this.btnConfirmPrimary = document.getElementById('btn-confirm-primary');

    this.btnUndo = document.getElementById('btn-undo');
    this.btnRedo = document.getElementById('btn-redo');

    this.modeModelBtn = document.getElementById('mode-model');
    this.modeRenderBtn = document.getElementById('mode-render');
    this.btnPlayMode = document.getElementById('btn-play-mode');
    this.playModeOverlay = document.getElementById('play-mode-overlay');
    this.btnExitPlayMode = document.getElementById('btn-exit-play-mode');
    this.playFlightBadge = document.getElementById('play-flight-badge');
    this.playPauseNotice = document.getElementById('play-pause-notice');
    this.btnResumePlayMode = document.getElementById('btn-resume-play-mode');
    this.btnPauseExitMode = document.getElementById('btn-pause-exit-mode');
    this.btnCameraMode = document.getElementById('btn-camera-mode');
    this.camModeLabel = document.getElementById('cam-mode-label');
    this.btnFreeLookStyle = document.getElementById('btn-free-look-style');
    this.freeLookStyleLabel = document.getElementById('free-look-style-label');
    this.btnCameraProj = document.getElementById('btn-camera-proj');
    this.btnCenterView = document.getElementById('btn-center-view');

    this.btnHudCamMode = document.getElementById('btn-hud-cam-mode');
    this.hudCamModeLabel = document.getElementById('hud-cam-mode-label');
    this.btnHudLookStyle = document.getElementById('btn-hud-look-style');
    this.hudLookStyleLabel = document.getElementById('hud-look-style-label');

    this.fileImportJson = document.getElementById('file-import-json');
    this.btnImportJson = document.getElementById('btn-import-json');
    this.btnExportVs1 = document.getElementById('btn-export-vs1');
    this.btnExportJson = document.getElementById('btn-export-json');
    this.btnExportRbxmx = document.getElementById('btn-export-rbxmx');
    this.btnScreenshot = document.getElementById('btn-screenshot');

    this.selectionToolbar = document.getElementById('selection-toolbar');
    this.selCountSpan = document.getElementById('sel-count');

    this.paletteGrid = document.getElementById('palette-grid');
    this.activeHexLabel = document.getElementById('active-hex-label');
    this.colorPicker = document.getElementById('color-picker');
    this.colorPreviewSwatch = document.getElementById('color-preview-swatch');
    this.btnSaveSwatch = document.getElementById('btn-save-swatch');

    this.activeMatBadge = document.getElementById('active-mat-badge');
    this.sliderRoughness = document.getElementById('slider-roughness');
    this.valRoughness = document.getElementById('val-roughness');
    this.sliderMetalness = document.getElementById('slider-metalness');
    this.valMetalness = document.getElementById('val-metalness');
    this.sliderOpacity = document.getElementById('slider-opacity');
    this.valOpacity = document.getElementById('val-opacity');
    this.sliderEmissive = document.getElementById('slider-emissive');
    this.valEmissive = document.getElementById('val-emissive');

    this.sliderSunAzimuth = document.getElementById('slider-sun-azimuth');
    this.valSunAzimuth = document.getElementById('val-sun-azimuth');
    this.sliderSunElevation = document.getElementById('slider-sun-elevation');
    this.valSunElevation = document.getElementById('val-sun-elevation');
    this.sliderSunIntensity = document.getElementById('slider-sun-intensity');
    this.valSunIntensity = document.getElementById('val-sun-intensity');

    this.chkGrid = document.getElementById('chk-grid');
    this.chkEdges = document.getElementById('chk-edges');
    this.chkShadows = document.getElementById('chk-shadows');
    this.chkAO = document.getElementById('chk-ao');
    this.chkBloom = document.getElementById('chk-bloom');
    this.chkTransparentPng = document.getElementById('chk-transparent-png');

    this.activeShapeBadge = document.getElementById('active-shape-badge');
    this.dimX = document.getElementById('dim-x');
    this.dimY = document.getElementById('dim-y');
    this.dimZ = document.getElementById('dim-z');
    this.activeAnchorBadge = document.getElementById('active-anchor-badge');

    this.hudToolLabel = document.getElementById('hud-tool-label');
    this.coordX = document.getElementById('coord-x');
    this.coordY = document.getElementById('coord-y');
    this.coordZ = document.getElementById('coord-z');
    this.hudVoxelCount = document.getElementById('hud-voxel-count');
    this.hudShapeLabel = document.getElementById('hud-shape-label');
    this.hudAnchorLabel = document.getElementById('hud-anchor-label');
    this.hudSnapLabel = document.getElementById('hud-snap-label');
    this.shapeOpPanel = document.getElementById('shape-op-panel');
    this.boxPlanePanel = document.getElementById('box-plane-panel');
    this.toastContainer = document.getElementById('toast-container');

    this.btnHelp = document.getElementById('btn-help');
    this.helpModal = document.getElementById('help-modal');
    this.btnCloseHelp = document.getElementById('btn-close-help');
    this.btnDismissHelp = document.getElementById('btn-dismiss-help');

    // Panel Inspector & Vistas
    this.panelRight = document.getElementById('panel-right');
    this.inspectorStandardView = document.getElementById('inspector-standard-view');
    this.inspectorAiView = document.getElementById('inspector-ai-view');

    // Agente IA & Chat
    this.btnToolAi = document.getElementById('btn-tool-ai');
    this.aiActiveModelPill = document.getElementById('ai-active-model-pill');
    this.btnAiOpenSettings = document.getElementById('btn-ai-open-settings');
    this.btnAiClearChat = document.getElementById('btn-ai-clear-chat');
    this.aiChatStatusBar = document.getElementById('ai-chat-status-bar');
    this.aiStatusIndicator = document.getElementById('ai-status-indicator');
    this.aiStatusText = document.getElementById('ai-status-text');
    this.aiSessionTokens = document.getElementById('ai-session-tokens');
    this.aiSessionTokensCount = document.getElementById('ai-session-tokens-count');
    this.aiSessionInputTokens = document.getElementById('ai-session-input-tokens');
    this.aiSessionOutputTokens = document.getElementById('ai-session-output-tokens');
    this.aiSessionTotalTokens = document.getElementById('ai-session-total-tokens');
    this.sessionTokens = { input: 0, output: 0, total: 0 };
    this.aiChatMessages = document.getElementById('ai-chat-messages');
    this.aiChatForm = document.getElementById('ai-chat-form');
    this.aiEditModeBanner = document.getElementById('ai-edit-mode-banner');
    this.aiRevertChangesCheckbox = document.getElementById('ai-revert-changes-checkbox');
    this.btnCancelEditMsg = document.getElementById('btn-cancel-edit-msg');
    this.aiPromptInput = document.getElementById('ai-prompt-input');
    this.aiFileInput = document.getElementById('ai-file-input');
    this.btnAiAttach = document.getElementById('btn-ai-attach');
    this.aiAttachmentList = document.getElementById('ai-attachments');
    this.aiAttachmentError = document.getElementById('ai-attachment-error');
    this.aiAttachments = [];
    this.isReadingChatFiles = false;
    this.btnAiStop = document.getElementById('btn-ai-stop');
    this.btnAiSend = document.getElementById('btn-ai-send');

    // Modal Ajustes IA y Gobernador de Cuota
    this.aiSettingsModal = document.getElementById('ai-settings-modal');
    this.btnCloseAiSettings = document.getElementById('btn-close-ai-settings');
    this.btnAiCancelSettings = document.getElementById('btn-ai-cancel-settings');
    this.btnAiSaveSettings = document.getElementById('btn-ai-save-settings');
    this.btnAiValidateConn = document.getElementById('btn-ai-validate-conn');
    this.btnAiValidateSave = document.getElementById('btn-ai-validate-save');
    this.aiGoogleModel = document.getElementById('ai-google-model');
    this.aiOpenrouterModel = document.getElementById('ai-openrouter-model');
    this.aiGovMode = document.getElementById('ai-gov-mode');
    this.aiGovMaxIterations = document.getElementById('ai-gov-max-iterations');
    this.aiGovRpm = document.getElementById('ai-gov-rpm');
    this.aiGovMinDelay = document.getElementById('ai-gov-min-delay');
    this.aiGovSlidingWindow = document.getElementById('ai-gov-sliding-window');
    this.aiGovAutoRetry = document.getElementById('ai-gov-auto-retry');
    this.aiValidationStatusBox = document.getElementById('ai-validation-status-box');
    this.aiValidationTitle = document.getElementById('ai-validation-title');
    this.aiValidationMsg = document.getElementById('ai-validation-msg');
    this.aiTabGoogle = document.getElementById('ai-tab-panel-google');
    this.aiTabOpenrouter = document.getElementById('ai-tab-panel-openrouter');

    // Sincronización y Respaldo en GitHub
    this.cloudSyncGroup = document.getElementById('cloud-sync-group');
    this.btnCloudSync = document.getElementById('btn-cloud-sync');
    this.cloudSyncDot = document.getElementById('cloud-sync-dot');
    this.cloudSyncLabel = document.getElementById('cloud-sync-label');
    this.btnCloudSyncSettings = document.getElementById('btn-cloud-sync-settings');
    this.githubSyncModal = document.getElementById('github-sync-modal');
    this.btnCloseSyncModal = document.getElementById('btn-close-sync-modal');
    this.btnSyncDismiss = document.getElementById('btn-sync-dismiss');
    this.syncRepoName = document.getElementById('sync-repo-name');
    this.syncServerBadge = document.getElementById('sync-server-badge');
    this.syncAuthStatusPill = document.getElementById('sync-auth-status-pill');
    this.syncUnconfiguredMsg = document.getElementById('sync-unconfigured-msg');
    this.syncAuthForm = document.getElementById('sync-auth-form');
    this.syncPasswordInput = document.getElementById('sync-password-input');
    this.btnSyncAuth = document.getElementById('btn-sync-auth');
    this.btnSyncLogout = document.getElementById('btn-sync-logout');
    this.syncLocalCount = document.getElementById('sync-local-count');
    this.syncLocalState = document.getElementById('sync-local-state');
    this.syncFlowBadge = document.getElementById('sync-flow-badge');
    this.syncFlowText = document.getElementById('sync-flow-text');
    this.syncRemoteSha = document.getElementById('sync-remote-sha');
    this.syncRemoteTime = document.getElementById('sync-remote-time');
    this.syncOptAutoSync = document.getElementById('sync-opt-autosync');
    this.syncOptFocusCheck = document.getElementById('sync-opt-focus-check');
    this.syncOptAiConfig = document.getElementById('sync-opt-ai-config');
    this.syncOptConflictStrat = document.getElementById('sync-opt-conflict-strat');
    this.syncFeedbackBox = document.getElementById('sync-feedback-box');
    this.syncFeedbackTitle = document.getElementById('sync-feedback-title');
    this.syncFeedbackMsg = document.getElementById('sync-feedback-msg');
    this.btnSyncCheckRemote = document.getElementById('btn-sync-check-remote');
    this.btnSyncExecuteNow = document.getElementById('btn-sync-execute-now');

    // Exportación e Importación de Copia de Seguridad Completa (Workspace Bundle)
    this.btnExportFullWorkspace = document.getElementById('btn-export-full-workspace');
    this.btnImportFullWorkspace = document.getElementById('btn-import-full-workspace');
    this.fileImportWorkspace = document.getElementById('file-import-workspace');
    this.btnModalExportWorkspace = document.getElementById('btn-modal-export-workspace');
    this.btnModalImportWorkspace = document.getElementById('btn-modal-import-workspace');
  }

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  formatRelativeDate(isoString) {
    if (!isoString) return 'Reciente';
    try {
      const date = new Date(isoString);
      const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
      if (diffSec < 45) return 'Hace instantes';
      if (diffSec < 3600) return `Hace ${Math.floor(diffSec / 60)} min`;
      if (diffSec < 86400) return `Hace ${Math.floor(diffSec / 3600)} h`;
      return date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
    } catch {
      return 'Guardado';
    }
  }

  bindConfirmModal() {
    const closeConfirm = () => {
      if (this.confirmModal) this.confirmModal.classList.add('hidden');
      this.confirmCallbacks = null;
    };

    if (this.btnCloseConfirmModal) {
      this.btnCloseConfirmModal.addEventListener('click', closeConfirm);
    }
    if (this.btnConfirmCancel) {
      this.btnConfirmCancel.addEventListener('click', closeConfirm);
    }
    if (this.confirmModal) {
      this.confirmModal.addEventListener('click', (e) => {
        if (e.target === this.confirmModal) closeConfirm();
      });
    }
    if (this.btnConfirmSecondary) {
      this.btnConfirmSecondary.addEventListener('click', () => {
        const cb = this.confirmCallbacks?.onSecondary;
        closeConfirm();
        if (cb) cb();
      });
    }
    if (this.btnConfirmPrimary) {
      this.btnConfirmPrimary.addEventListener('click', () => {
        const cb = this.confirmCallbacks?.onPrimary;
        closeConfirm();
        if (cb) cb();
      });
    }
  }

  closeConfirmModal() {
    if (this.confirmModal) this.confirmModal.classList.add('hidden');
    this.confirmCallbacks = null;
  }

  /**
   * Si hay cambios sin guardar en el proyecto activo, solicita confirmación antes de cambiar/crear otro.
   */
  requestSafeProjectAction(actionLabel, targetCallback) {
    if (!this.storageManager.isDirty) {
      targetCallback();
      return;
    }

    const currentName = this.escapeHtml(this.projectNameInput.value || this.storageManager.workingName || 'Proyecto actual');
    this.confirmModalBadge.textContent = 'CAMBIOS PENDIENTES';
    this.confirmModalTitle.textContent = 'Proyecto con ediciones sin guardar';
    this.confirmModalMessage.innerHTML =
      `Has realizado cambios en <strong>«${currentName}»</strong> que aún no se han guardado. ¿Qué deseas hacer antes de ${actionLabel}?`;

    this.btnConfirmSecondary.classList.remove('hidden');
    this.btnConfirmSecondary.textContent = 'Descartar cambios';
    this.btnConfirmPrimary.textContent = 'Guardar y continuar';

    this.confirmCallbacks = {
      onPrimary: () => {
        this.storageManager.saveActiveProject(this.projectNameInput.value);
        targetCallback();
      },
      onSecondary: () => {
        targetCallback();
      }
    };

    this.confirmModal.classList.remove('hidden');
  }

  /**
   * Solicita confirmación para eliminar un proyecto permanentemente de la biblioteca.
   */
  requestDeleteProject(project) {
    if (!project) return;
    const safeName = this.escapeHtml(project.name);
    this.confirmModalBadge.textContent = 'ELIMINAR';
    this.confirmModalTitle.textContent = 'Confirmar eliminación de proyecto';
    this.confirmModalMessage.innerHTML =
      `¿Estás seguro de que deseas eliminar el proyecto <strong>«${safeName}»</strong> (${project.voxelCount} bloques) de tu biblioteca? Esta acción no se puede deshacer.`;

    this.btnConfirmSecondary.classList.add('hidden');
    this.btnConfirmPrimary.textContent = 'Eliminar proyecto';

    this.confirmCallbacks = {
      onPrimary: () => {
        this.storageManager.deleteProject(project.id);
        this.renderPalette();
      }
    };

    this.confirmModal.classList.remove('hidden');
  }

  syncProjectUI({ projects, activeProject, workingName, isDirty }) {
    if (this.projectNameInput && document.activeElement !== this.projectNameInput) {
      this.projectNameInput.value = workingName || (activeProject ? activeProject.name : 'Proyecto');
    }

    if (this.projectsCountBadge) {
      this.projectsCountBadge.textContent = projects.length;
    }

    if (this.projectsMenuSubtitle) {
      this.projectsMenuSubtitle.textContent = `${projects.length} ${projects.length === 1 ? 'guardado' : 'guardados'}`;
    }

    if (this.projectDirtyBadge && this.projectStatusText) {
      this.projectDirtyBadge.classList.toggle('is-dirty', isDirty);
      this.projectDirtyBadge.classList.toggle('is-saved', !isDirty);
      this.projectStatusText.textContent = isDirty ? 'Sin guardar' : 'Guardado';
      this.projectDirtyBadge.title = isDirty
        ? 'Este proyecto tiene modificaciones sin guardar (Presiona Guardar o Ctrl+S)'
        : 'Todos los cambios del lienzo 3D están guardados en este proyecto';
    }

    if (this.btnSaveProject) {
      this.btnSaveProject.disabled = !isDirty;
      this.btnSaveProject.classList.toggle('is-dirty', isDirty);
    }

    const titleName = workingName || (activeProject ? activeProject.name : 'Proyecto');
    document.title = `${isDirty ? '● ' : ''}${titleName} — VOXEL // Estudio de Modelado 3D`;

    if (!this.renamingProjectId) {
      this.renderProjectsList();
    }
  }

  renderProjectsList() {
    if (!this.projectsList) return;
    this.projectsList.innerHTML = '';

    const projects = this.storageManager.projects;
    const activeId = this.storageManager.activeProjectId;
    const isDirty = this.storageManager.isDirty;

    projects.forEach((proj) => {
      const isActive = proj.id === activeId;
      const isRenaming = this.renamingProjectId === proj.id;

      const row = document.createElement('div');
      row.className = 'project-item' + (isActive ? ' active' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(isActive));

      const mainCol = document.createElement('div');
      mainCol.className = 'project-item-main';

      if (isRenaming) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'project-rename-input';
        input.value = isActive ? (this.projectNameInput.value || proj.name) : proj.name;
        input.spellcheck = false;

        const commitRename = () => {
          if (this.renamingProjectId !== proj.id) return;
          const nextName = input.value.trim() || proj.name;
          this.renamingProjectId = null;
          this.storageManager.renameProject(proj.id, nextName);
          if (isActive && this.projectNameInput) {
            this.projectNameInput.value = nextName;
          }
          this.renderProjectsList();
        };

        input.addEventListener('click', (e) => e.stopPropagation());
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitRename();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this.renamingProjectId = null;
            this.renderProjectsList();
          }
        });
        input.addEventListener('blur', () => commitRename());

        mainCol.appendChild(input);
        setTimeout(() => {
          input.focus();
          input.select();
        }, 10);
      } else {
        const headerRow = document.createElement('div');
        headerRow.className = 'project-item-header';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'project-item-name';
        nameSpan.textContent = isActive ? (this.storageManager.workingName || proj.name) : proj.name;
        headerRow.appendChild(nameSpan);

        if (isActive) {
          const badge = document.createElement('span');
          badge.className = 'project-item-badge' + (isDirty ? ' is-dirty' : '');
          badge.textContent = isDirty ? '● EDITADO' : 'ACTIVO';
          headerRow.appendChild(badge);
        }

        const metaRow = document.createElement('div');
        metaRow.className = 'project-item-meta';
        const blockCount = isActive ? this.store.voxels.size : (proj.voxelCount ?? 0);
        metaRow.textContent = `${blockCount.toLocaleString('es-MX')} bloques · ${this.formatRelativeDate(proj.updatedAt)}`;

        mainCol.appendChild(headerRow);
        mainCol.appendChild(metaRow);
      }

      const actionsCol = document.createElement('div');
      actionsCol.className = 'project-item-actions';

      // Botón Renombrar
      const btnRename = document.createElement('button');
      btnRename.className = 'project-action-btn';
      btnRename.title = 'Renombrar proyecto';
      btnRename.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M12 20h9"></path>
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
        </svg>
      `;
      btnRename.addEventListener('click', (e) => {
        e.stopPropagation();
        this.renamingProjectId = proj.id;
        this.renderProjectsList();
      });

      // Botón Duplicar
      const btnDuplicate = document.createElement('button');
      btnDuplicate.className = 'project-action-btn';
      btnDuplicate.title = 'Duplicar este proyecto';
      btnDuplicate.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
        </svg>
      `;
      btnDuplicate.addEventListener('click', (e) => {
        e.stopPropagation();
        this.storageManager.duplicateProject(proj.id);
        this.renderPalette();
      });

      // Botón Copiar VS1
      const btnCopyVS1 = document.createElement('button');
      btnCopyVS1.className = 'project-action-btn';
      btnCopyVS1.title = 'Copiar representación compacta VS1 al portapapeles';
      btnCopyVS1.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      btnCopyVS1.addEventListener('click', (e) => {
        e.stopPropagation();
        let vs1 = '';
        try {
          if (isActive) {
            vs1 = this.store.toVS1(proj.name);
          } else {
            vs1 = VS1Codec.encode(proj);
          }
          navigator.clipboard.writeText(vs1).then(() => {
            this.showToast('Código VS1 copiado al portapapeles');
          }).catch(() => {
            this.showToast('No se pudo copiar al portapapeles');
          });
        } catch (err) {
          this.showToast('Error al generar código VS1');
        }
      });

      // Botón Eliminar
      const btnDelete = document.createElement('button');
      btnDelete.className = 'project-action-btn danger';
      btnDelete.title = 'Eliminar proyecto';
      btnDelete.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
      `;
      btnDelete.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeProjectsMenu();
        this.requestDeleteProject(proj);
      });

      actionsCol.appendChild(btnRename);
      actionsCol.appendChild(btnDuplicate);
      actionsCol.appendChild(btnCopyVS1);
      actionsCol.appendChild(btnDelete);

      row.appendChild(mainCol);
      row.appendChild(actionsCol);

      row.addEventListener('click', () => {
        if (this.renamingProjectId === proj.id) return;
        if (isActive) {
          this.closeProjectsMenu();
          return;
        }
        this.closeProjectsMenu();
        this.requestSafeProjectAction(`abrir el proyecto «${this.escapeHtml(proj.name)}»`, () => {
          this.storageManager.selectProject(proj.id);
          this.renderPalette();
        });
      });

      this.projectsList.appendChild(row);
    });
  }

  closeProjectsMenu() {
    if (this.projectsMenu) {
      this.projectsMenu.classList.add('hidden');
    }
    if (this.btnProjects) {
      this.btnProjects.classList.remove('active');
      this.btnProjects.setAttribute('aria-expanded', 'false');
    }
    this.renamingProjectId = null;
  }

  bindHelpModal() {
    if (this.btnHelp) {
      this.btnHelp.addEventListener('click', () => this.openHelpModal());
    }
    if (this.btnCloseHelp) {
      this.btnCloseHelp.addEventListener('click', () => this.closeHelpModal());
    }
    if (this.btnDismissHelp) {
      this.btnDismissHelp.addEventListener('click', () => this.closeHelpModal());
    }
    if (this.helpModal) {
      this.helpModal.addEventListener('click', (e) => {
        if (e.target === this.helpModal) {
          this.closeHelpModal();
        }
      });
    }
  }

  openHelpModal() {
    if (this.helpModal) this.helpModal.classList.remove('hidden');
  }

  closeHelpModal() {
    if (this.helpModal) this.helpModal.classList.add('hidden');
  }

  toggleHelpModal() {
    if (!this.helpModal) return;
    if (this.helpModal.classList.contains('hidden')) {
      this.openHelpModal();
    } else {
      this.closeHelpModal();
    }
  }

  showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    this.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 2400);
  }

  renderPalette() {
    this.paletteGrid.innerHTML = '';
    this.store.palette.forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.className = 'palette-swatch' + (idx === this.store.activeSwatchIndex ? ' active' : '');
      btn.style.backgroundColor = hex;
      btn.title = `${hex} (Ranura ${idx + 1})`;
      btn.addEventListener('click', () => {
        this.store.activeSwatchIndex = idx;
        this.store.setBrushColor(this.store.palette[idx]);
        this.updatePaletteActiveSwatch();
      });
      this.paletteGrid.appendChild(btn);
    });
  }

  updatePaletteActiveSwatch() {
    const swatches = this.paletteGrid.querySelectorAll('.palette-swatch');
    swatches.forEach((el, idx) => {
      el.classList.toggle('active', idx === this.store.activeSwatchIndex);
      el.style.backgroundColor = this.store.palette[idx];
    });
  }

  bindTopBar() {
    // Posicionamiento dinámico del panel desplegable de proyectos
    const updateProjectsMenuPos = () => {
      if (!this.btnProjects || !this.projectsMenu) return;
      const rect = this.btnProjects.getBoundingClientRect();
      const maxLeft = Math.max(12, window.innerWidth - 360);
      this.projectsMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
      this.projectsMenu.style.left = `${Math.min(Math.round(rect.left), maxLeft)}px`;
    };

    if (this.btnProjects && this.projectsMenu) {
      this.btnProjects.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = this.projectsMenu.classList.toggle('hidden');
        this.btnProjects.classList.toggle('active', !isHidden);
        this.btnProjects.setAttribute('aria-expanded', String(!isHidden));
        if (!isHidden) {
          this.renamingProjectId = null;
          this.renderProjectsList();
          updateProjectsMenuPos();
        }
      });
    }

    const topBarEl = document.querySelector('.top-bar');
    if (topBarEl) {
      topBarEl.addEventListener('scroll', () => {
        if (this.projectsMenu && !this.projectsMenu.classList.contains('hidden')) {
          updateProjectsMenuPos();
        }
      });
    }

    window.addEventListener('resize', () => {
      if (this.projectsMenu && !this.projectsMenu.classList.contains('hidden')) {
        updateProjectsMenuPos();
      }
    });

    window.addEventListener('click', (e) => {
      if (
        this.projectsMenu &&
        !this.projectsMenu.classList.contains('hidden') &&
        !this.projectsMenu.contains(e.target) &&
        !this.btnProjects.contains(e.target)
      ) {
        this.closeProjectsMenu();
      }
    });

    // Crear nuevo proyecto en blanco
    if (this.btnNewBlankProject) {
      this.btnNewBlankProject.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeProjectsMenu();
        this.requestSafeProjectAction('crear un nuevo proyecto en blanco', () => {
          this.storageManager.createNewProject('clear');
          this.renderPalette();
        });
      });
    }

    // Crear nuevo proyecto a partir de una plantilla
    if (this.projectsMenu) {
      this.projectsMenu.querySelectorAll('[data-template]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const tplId = btn.dataset.template;
          this.closeProjectsMenu();
          this.requestSafeProjectAction('crear un proyecto desde plantilla', () => {
            this.storageManager.createNewProject(tplId);
            this.renderPalette();
          });
        });
      });
    }

    // Vaciar el lienzo del proyecto activo
    if (this.btnClearActiveCanvas) {
      this.btnClearActiveCanvas.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeProjectsMenu();
        this.storageManager.clearActiveCanvas();
      });
    }

    // Exportar e Importar Copia de Seguridad Completa (Workspace Bundle)
    if (this.btnExportFullWorkspace) {
      this.btnExportFullWorkspace.addEventListener('click', (e) => {
        e.stopPropagation();
        this.exportFullWorkspace();
      });
    }
    if (this.btnImportFullWorkspace) {
      this.btnImportFullWorkspace.addEventListener('click', (e) => {
        e.stopPropagation();
        this.triggerImportFullWorkspace();
      });
    }
    if (this.fileImportWorkspace) {
      this.fileImportWorkspace.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) {
          this.handleWorkspaceFileImport(file);
          this.fileImportWorkspace.value = '';
        }
      });
    }

    // Botón Guardar cambios en el proyecto activo
    if (this.btnSaveProject) {
      this.btnSaveProject.addEventListener('click', () => {
        this.storageManager.saveActiveProject(this.projectNameInput.value);
      });
    }

    // Undo / Redo
    this.btnUndo.addEventListener('click', () => {
      if (this.store.undo()) {
        this.meshBuilder.rebuild();
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
      }
    });

    this.btnRedo.addEventListener('click', () => {
      if (this.store.redo()) {
        this.meshBuilder.rebuild();
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
      }
    });

    // Simetría X / Y / Z
    document.querySelectorAll('[data-symmetry]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const axis = btn.dataset.symmetry;
        this.store.symmetry[axis] = !this.store.symmetry[axis];
        btn.classList.toggle('active', this.store.symmetry[axis]);
        this.sceneManager.updateSymmetryGuides(this.store.symmetry);
      });
    });

    // Conmutador Modelar / Estudio Render
    this.modeModelBtn.addEventListener('click', () => this.sceneManager.setMode('model'));
    this.modeRenderBtn.addEventListener('click', () => this.sceneManager.setMode('render'));
    this.toggleViewMode = () => {
      this.sceneManager.setMode(this.sceneManager.mode === 'model' ? 'render' : 'model');
    };

    // Modo de Cámara: Órbita Clásica vs Cámara Libre
    this.syncCameraModeUI = (mode) => {
      const isFree = mode === 'free';
      const text = isFree ? 'LIBRE' : 'ÓRBITA';
      if (this.camModeLabel) this.camModeLabel.textContent = text;
      if (this.hudCamModeLabel) this.hudCamModeLabel.textContent = text;
      if (this.btnCameraMode) this.btnCameraMode.classList.toggle('active', isFree);
      if (this.btnHudCamMode) this.btnHudCamMode.classList.toggle('active', isFree);

      const isFps = this.sceneManager.freeLookStyle === 'fps';
      const hintEl = document.getElementById('hud-nav-hint');
      if (hintEl) {
        if (isFree) {
          hintEl.innerHTML = isFps
            ? '<kbd>Flechas / NumPad</kbd> Navegar · <kbd>Clic Der + Mover</kbd> Mirada Juego 3D'
            : '<kbd>Flechas / NumPad</kbd> Navegar · <kbd>Clic Der</kbd> Orbitar Pivote Cursor';
        } else {
          hintEl.innerHTML = '<kbd>Clic Der</kbd> Orbitar Objetivo Fijo · <kbd>K</kbd> Pasar a Cámara Libre';
        }
      }
    };

    // Estilo de giro en Cámara Libre: Pivote en Cursor vs Juego 3D FPS
    this.syncFreeLookStyleUI = (style) => {
      const isFps = style === 'fps';
      const label = isFps ? 'JUEGO 3D' : 'PIVOTE';
      if (this.freeLookStyleLabel) this.freeLookStyleLabel.textContent = label;
      if (this.hudLookStyleLabel) this.hudLookStyleLabel.textContent = label;
      if (this.btnFreeLookStyle) this.btnFreeLookStyle.classList.toggle('active', isFps);
      if (this.btnHudLookStyle) this.btnHudLookStyle.classList.toggle('active', isFps);

    };

    this.toggleCameraMode = () => {
      const bounds = this.store.getBoundingBox();
      const next = this.sceneManager.toggleCameraNavMode(bounds.center);
      const lookStyle = this.sceneManager.freeLookStyle === 'fps' ? 'Juego 3D (FPS)' : 'Pivote en Cursor';
      this.showToast(next === 'free' ? `Cámara Libre activada · ${lookStyle}` : 'Cámara Orbital Clásica activada');
    };

    this.toggleFreeLookStyle = () => {
      const next = this.sceneManager.toggleFreeLookStyle();
      this.showToast('Giro de Cámara Libre · ' + (next === 'fps' ? 'Juego 3D (FPS)' : 'Pivote en Cursor'));
    };

    if (this.btnCameraMode) {
      this.btnCameraMode.addEventListener('click', () => this.toggleCameraMode());
    }
    if (this.btnHudCamMode) {
      this.btnHudCamMode.addEventListener('click', () => this.toggleCameraMode());
    }
    if (this.btnFreeLookStyle) {
      this.btnFreeLookStyle.addEventListener('click', () => this.toggleFreeLookStyle());
    }
    if (this.btnHudLookStyle) {
      this.btnHudLookStyle.addEventListener('click', () => this.toggleFreeLookStyle());
    }

    // Proyección de cámara
    this.btnCameraProj.addEventListener('click', () => this.sceneManager.toggleProjection());

    // Presets de cámara
    document.querySelectorAll('.cam-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bounds = this.store.getBoundingBox();
        this.sceneManager.setCameraPreset(btn.dataset.cam, bounds.center);
      });
    });

    this.btnCenterView.addEventListener('click', () => {
      this.sceneManager.frameBounds(this.store.getBoundingBox());
    });

    // Importar / Exportar VS1, JSON y Captura PNG
    this.btnImportJson.addEventListener('click', () => {
      this.fileImportJson.click();
    });

    this.fileImportJson.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) {
        this.requestSafeProjectAction('importar el archivo como nuevo proyecto', () => {
          this.storageManager.importFile(file, (loadedName) => {
            this.projectNameInput.value = loadedName;
            this.renderPalette();
          });
        });
      }
      this.fileImportJson.value = '';
    });

    if (this.btnExportVs1) {
      this.btnExportVs1.addEventListener('click', () => {
        this.storageManager.exportVS1(this.projectNameInput.value);
      });
    }

    this.btnExportJson.addEventListener('click', () => {
      this.storageManager.exportJSON(this.projectNameInput.value);
    });

    if (this.btnExportRbxmx) {
      this.btnExportRbxmx.addEventListener('click', () => {
        this.storageManager.exportRBXMX(this.projectNameInput.value);
      });
    }

    this.btnScreenshot.addEventListener('click', () => {
      this.storageManager.exportPNG(this.projectNameInput.value);
    });

    this.projectNameInput.addEventListener('input', () => {
      this.storageManager.evaluateDirtyState(this.projectNameInput.value);
    });

    this.projectNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const clean = this.projectNameInput.value.trim();
        if (clean && this.storageManager.activeProjectId) {
          this.storageManager.renameProject(this.storageManager.activeProjectId, clean);
        }
        this.projectNameInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const active = this.storageManager.getActiveProject();
        if (active) {
          this.projectNameInput.value = active.name;
          this.storageManager.evaluateDirtyState(active.name);
        }
        this.projectNameInput.blur();
      }
    });

    this.projectNameInput.addEventListener('blur', () => {
      if (!this.projectNameInput.value.trim()) {
        const active = this.storageManager.getActiveProject();
        const fallback = active ? active.name : 'Proyecto sin título';
        this.projectNameInput.value = fallback;
        this.storageManager.evaluateDirtyState(fallback);
      }
    });
  }

  bindPlayMode() {
    if (this.btnPlayMode) {
      this.btnPlayMode.addEventListener('click', () => {
        if (this.playerController && this.playerController.isActive) {
          this.exitPlayMode();
        } else {
          this.enterPlayMode();
        }
      });
    }

    if (this.btnExitPlayMode) {
      this.btnExitPlayMode.addEventListener('click', () => {
        this.exitPlayMode();
      });
    }

    if (this.btnPauseExitMode) {
      this.btnPauseExitMode.addEventListener('click', () => {
        this.exitPlayMode();
      });
    }

    if (this.btnResumePlayMode) {
      this.btnResumePlayMode.addEventListener('click', () => {
        if (this.playerController) {
          this.playerController.requestPointerLock();
        }
      });
    }

    if (this.playerController) {
      this.playerController.onModeChange = (isFlying) => {
        if (this.playFlightBadge) {
          this.playFlightBadge.textContent = isFlying ? 'VUELO' : 'CAMINATA';
          this.playFlightBadge.classList.toggle('badge-fly', isFlying);
          this.playFlightBadge.classList.toggle('badge-walk', !isFlying);
        }
      };

      this.playerController.onPauseStateChange = (isPaused) => {
        if (this.playPauseNotice) {
          this.playPauseNotice.classList.toggle('hidden', !isPaused);
        }
      };

      this.playerController.onExit = () => {
        if (this.btnPlayMode) this.btnPlayMode.classList.remove('active');
        if (this.modeModelBtn && this.modeRenderBtn) {
          const isRender = this.sceneManager.mode === 'render';
          this.modeRenderBtn.classList.toggle('active', isRender);
          this.modeModelBtn.classList.toggle('active', !isRender);
        }
      };
    }
  }

  enterPlayMode() {
    if (!this.playerController) return;
    this.meshBuilder.clearGhostPreview();
    if (this.btnPlayMode) this.btnPlayMode.classList.add('active');
    if (this.modeModelBtn) this.modeModelBtn.classList.remove('active');
    if (this.modeRenderBtn) this.modeRenderBtn.classList.remove('active');
    this.playerController.enter();
    this.showToast('Entraste al Mundo 3D. Muévete con WASD, salta con Espacio y doble toque para Volar.');
  }

  exitPlayMode() {
    if (!this.playerController) return;
    this.playerController.exit();
    this.showToast('Saliste del Modo Exploración.');
  }

  bindToolDock() {
    document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool;
        if (tool === 'ai' && this.toolController.activeTool === 'ai') {
          this.toolController.setTool(this._previousTool || 'attach');
        } else {
          if (this.toolController.activeTool !== 'ai') {
            this._previousTool = this.toolController.activeTool;
          }
          this.toolController.setTool(tool);
        }
      });
    });

    document.querySelectorAll('.op-btn[data-op]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toolController.setShapeOp(btn.dataset.op);
      });
    });

    document.querySelectorAll('.plane-btn[data-plane]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toolController.setBoxPlaneMode(btn.dataset.plane);
        const labels = {
          auto: 'Plano Caja: AUTOMÁTICO (Cara / Shift = Pared)',
          horizontal: 'Plano Caja: SUELO / TECHO (X-Z)',
          wall: 'Plano Caja: PARED VERTICAL'
        };
        this.showToast(labels[btn.dataset.plane] || btn.dataset.plane);
      });
    });
  }

  bindSelectionPanel() {
    document.getElementById('btn-sel-all').addEventListener('click', () => {
      this.store.selectAll();
      this.meshBuilder.rebuildSelectionOverlay();
    });

    document.getElementById('btn-sel-color').addEventListener('click', () => {
      this.store.selectByColor(this.store.activeBrush.color);
      this.meshBuilder.rebuildSelectionOverlay();
    });

    document.getElementById('btn-sel-clear').addEventListener('click', () => {
      this.store.clearSelection();
      this.meshBuilder.rebuildSelectionOverlay();
      this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
    });

    // Botones de traslación por ejes
    document.querySelectorAll('[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [dx, dy, dz] = btn.dataset.move.split(',').map(Number);
        if (this.store.translateSelection(dx, dy, dz)) {
          this.meshBuilder.rebuild();
          this.sceneManager.shiftCameraTarget(dx, dy, dz, true);
        }
      });
    });

    // Botones de rotación 90°
    document.querySelectorAll('[data-rotate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const axis = btn.dataset.rotate;
        if (this.store.rotateSelection(axis)) {
          this.meshBuilder.rebuild();
          this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        }
      });
    });

    document.getElementById('btn-sel-clone').addEventListener('click', () => {
      if (this.store.cloneSelection()) {
        this.meshBuilder.rebuild();
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        this.showToast('Selección clonada (+X, +Z)');
      }
    });

    document.getElementById('btn-sel-copy').addEventListener('click', () => {
      const count = this.store.copySelection();
      if (count > 0) this.showToast(`${count} bloques copiados al portapapeles`);
    });

    document.getElementById('btn-sel-paste').addEventListener('click', () => {
      if (this.store.pasteSelection()) {
        this.meshBuilder.rebuild();
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        this.showToast('Selección pegada');
      }
    });

    document.getElementById('btn-sel-apply-mat').addEventListener('click', () => {
      if (this.store.paintSelection(this.store.activeBrush)) {
        this.meshBuilder.rebuild();
        this.showToast('Color y material aplicados a la selección');
      }
    });

    document.getElementById('btn-sel-delete').addEventListener('click', () => {
      if (this.store.deleteSelection()) {
        this.meshBuilder.rebuild();
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        this.showToast('Selección eliminada');
      }
    });
  }

  bindShapeAndAnchorPanel() {
    // Pestañas de categoría de formas (Básicas, Alisar Bordes, Polígonos)
    document.querySelectorAll('.shape-cat-tab[data-cat]').forEach((tab) => {
      tab.addEventListener('click', () => {
        const cat = tab.dataset.cat;
        document.querySelectorAll('.shape-cat-tab').forEach((t) => {
          const isActive = t === tab;
          t.classList.toggle('active', isActive);
          t.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
        document.querySelectorAll('.shape-category-content[data-cat-content]').forEach((content) => {
          const match = content.dataset.catContent === cat;
          content.classList.toggle('active', match);
          content.classList.toggle('hidden', !match);
        });
      });
    });

    // Selector de tipo de forma geométrica
    document.querySelectorAll('.shape-btn[data-shape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setPieceShape(btn.dataset.shape);
        if (this.toolController.lastHitInfo) {
          this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
        }
      });
    });

    // Presets rápidos de pieza (dimensiones y forma)
    document.querySelectorAll('.preset-chip[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.applyShapePreset(btn.dataset.preset);
        if (this.toolController.lastHitInfo) {
          this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
        }
      });
    });

    // Inputs numéricos de dimensiones libres
    const onDimInput = () => {
      const x = Math.max(0.02, parseFloat(this.dimX?.value) || 1.0);
      const y = Math.max(0.02, parseFloat(this.dimY?.value) || 1.0);
      const z = Math.max(0.02, parseFloat(this.dimZ?.value) || 1.0);
      this.store.setPieceSize(x, y, z);
      if (this.toolController.lastHitInfo) {
        this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
      }
    };

    if (this.dimX) this.dimX.addEventListener('input', onDimInput);
    if (this.dimY) this.dimY.addEventListener('input', onDimInput);
    if (this.dimZ) this.dimZ.addEventListener('input', onDimInput);

    // Selector de punto de anclaje
    document.querySelectorAll('.anchor-btn[data-anchor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setPieceAnchor(btn.dataset.anchor);
        if (this.toolController.lastHitInfo) {
          this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
        }
      });
    });

    // Ajuste de cuadrícula / snap
    document.querySelectorAll('.snap-btn[data-snap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const snap = parseFloat(btn.dataset.snap);
        this.store.setPieceSnap(snap);
        if (this.toolController.lastHitInfo) {
          this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
        }
      });
    });
  }

  syncPieceConfigUI(config) {
    if (!config) return;

    const shapeInfo = SHAPE_TYPES[config.shape];
    const shapeLabel = shapeInfo ? shapeInfo.name.toUpperCase() : (config.shape || 'box').toUpperCase();
    const shortShapeLabel = shapeInfo
      ? (shapeInfo.shortName || shapeInfo.name.split(/[\/\(]/)[0].trim()).toUpperCase()
      : (config.shape || 'box').toUpperCase();

    if (this.activeShapeBadge) {
      this.activeShapeBadge.textContent = shapeLabel;
    }

    // Activar botón de forma correspondiente
    document.querySelectorAll('.shape-btn[data-shape]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shape === config.shape);
    });

    // Sincronizar automáticamente la pestaña visible si la forma pertenece a otra categoría
    if (shapeInfo && shapeInfo.category) {
      const targetCat = shapeInfo.category;
      document.querySelectorAll('.shape-cat-tab').forEach((t) => {
        const isActive = t.dataset.cat === targetCat;
        t.classList.toggle('active', isActive);
        t.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      document.querySelectorAll('.shape-category-content[data-cat-content]').forEach((c) => {
        const match = c.dataset.catContent === targetCat;
        c.classList.toggle('active', match);
        c.classList.toggle('hidden', !match);
      });
    }

    if (this.dimX && document.activeElement !== this.dimX) {
      this.dimX.value = Number(config.size.x).toFixed(2).replace(/\.?0+$/, '') || '1';
    }
    if (this.dimY && document.activeElement !== this.dimY) {
      this.dimY.value = Number(config.size.y).toFixed(2).replace(/\.?0+$/, '') || '1';
    }
    if (this.dimZ && document.activeElement !== this.dimZ) {
      this.dimZ.value = Number(config.size.z).toFixed(2).replace(/\.?0+$/, '') || '1';
    }

    // Comprobar coincidencia con presets
    document.querySelectorAll('.preset-chip[data-preset]').forEach((btn) => {
      const p = SHAPE_PRESETS[btn.dataset.preset];
      if (p) {
        const match =
          p.shape === config.shape &&
          Math.abs(p.size.x - config.size.x) < 0.001 &&
          Math.abs(p.size.y - config.size.y) < 0.001 &&
          Math.abs(p.size.z - config.size.z) < 0.001;
        btn.classList.toggle('active', match);
      }
    });

    if (this.activeAnchorBadge) {
      this.activeAnchorBadge.textContent = (config.anchor || 'bottom').toUpperCase();
    }
    document.querySelectorAll('.anchor-btn[data-anchor]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.anchor === config.anchor);
    });

    document.querySelectorAll('.snap-btn[data-snap]').forEach((btn) => {
      const snapVal = parseFloat(btn.dataset.snap);
      btn.classList.toggle('active', Math.abs(snapVal - (config.snapGrid ?? 0.5)) < 0.01);
    });

    if (this.hudShapeLabel) {
      this.hudShapeLabel.textContent = shortShapeLabel;
    }
    if (this.hudAnchorLabel) {
      this.hudAnchorLabel.textContent = (config.anchor || 'bottom').toUpperCase();
    }
    if (this.hudSnapLabel) {
      const s = config.snapGrid ?? 0.5;
      this.hudSnapLabel.textContent = s > 0 ? `SNAP ${s}` : 'LIBRE';
    }
  }

  bindInspector() {
    this.colorPicker.addEventListener('input', (e) => {
      this.store.setBrushColor(e.target.value);
    });

    this.btnSaveSwatch.addEventListener('click', () => {
      this.store.palette[this.store.activeSwatchIndex] = this.store.activeBrush.color;
      this.updatePaletteActiveSwatch();
      this.storageManager.evaluateDirtyState(this.projectNameInput.value);
      this.showToast(`Color ${this.store.activeBrush.color} guardado en ranura ${this.store.activeSwatchIndex + 1}`);
    });

    // Tipo de material físico
    document.querySelectorAll('.mat-btn[data-material]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.store.setMaterialPreset(btn.dataset.material);
      });
    });

    // Sliders de material
    this.sliderRoughness.addEventListener('input', (e) => {
      this.store.setBrushParam('roughness', parseFloat(e.target.value));
      this.meshBuilder.rebuild();
    });

    this.sliderMetalness.addEventListener('input', (e) => {
      this.store.setBrushParam('metalness', parseFloat(e.target.value));
      this.meshBuilder.rebuild();
    });

    this.sliderOpacity.addEventListener('input', (e) => {
      this.store.setBrushParam('opacity', parseFloat(e.target.value));
      this.meshBuilder.rebuild();
    });

    this.sliderEmissive.addEventListener('input', (e) => {
      this.store.setBrushParam('emissive', parseFloat(e.target.value));
      this.meshBuilder.rebuild();
    });

    // Sliders de iluminación de estudio
    this.sliderSunAzimuth.addEventListener('input', (e) => {
      this.sceneManager.updateSetting('sunAzimuth', Number(e.target.value));
    });

    this.sliderSunElevation.addEventListener('input', (e) => {
      this.sceneManager.updateSetting('sunElevation', Number(e.target.value));
    });

    this.sliderSunIntensity.addEventListener('input', (e) => {
      this.sceneManager.updateSetting('sunIntensity', Number(e.target.value));
    });

    // Toggles de renderizado
    this.chkGrid.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('showGrid', e.target.checked);
    });

    this.chkEdges.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('showEdges', e.target.checked);
    });

    this.chkShadows.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('enableShadows', e.target.checked);
    });

    this.chkAO.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('enableAO', e.target.checked);
    });

    this.chkBloom.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('enableBloom', e.target.checked);
    });

    this.chkTransparentPng.addEventListener('change', (e) => {
      this.sceneManager.updateSetting('transparentPng', e.target.checked);
    });
  }

  bindSceneControls() {
    const sm = this.sceneManager;
    const sync = (key) => {
      if (!key || key === 'mode') {
        const isRender = sm.mode === 'render';
        this.modeModelBtn.classList.toggle('active', !isRender);
        this.modeRenderBtn.classList.toggle('active', isRender);
        document.getElementById('render-state-badge').textContent = isRender ? 'ESTUDIO ACTIVO' : 'TIEMPO REAL';
      }
      if (!key || key === 'mode' || Object.hasOwn(sm.settings, key)) {
        const settings = sm.settings;
        this.sliderSunAzimuth.value = settings.sunAzimuth;
        this.valSunAzimuth.textContent = `${settings.sunAzimuth}°`;
        this.sliderSunElevation.value = settings.sunElevation;
        this.valSunElevation.textContent = `${settings.sunElevation}°`;
        this.sliderSunIntensity.value = settings.sunIntensity;
        this.valSunIntensity.textContent = settings.sunIntensity.toFixed(1);
        this.chkGrid.checked = sm.gridGroup.visible;
        this.chkEdges.checked = settings.showEdges;
        this.chkShadows.checked = settings.enableShadows;
        this.chkAO.checked = settings.enableAO;
        this.chkBloom.checked = settings.enableBloom;
        this.chkTransparentPng.checked = settings.transparentPng;
      }
      if (!key || key === 'cameraNavMode' || key === 'freeLookStyle') {
        this.syncCameraModeUI(sm.cameraNavMode);
        this.syncFreeLookStyleUI(sm.freeLookStyle);
      }
      if (!key || key === 'isOrthographic') {
        this.btnCameraProj.textContent = sm.isOrthographic ? 'ORTO' : 'PERSP';
        this.btnCameraProj.classList.toggle('active', sm.isOrthographic);
      }
    };
    sm.addEventListener('viewchange', ({ detail }) => sync(detail));
    sync();
  }

  syncBrushUI(brush) {
    this.activeHexLabel.textContent = brush.color;
    this.colorPicker.value = brush.color;
    this.colorPreviewSwatch.style.backgroundColor = brush.color;

    const presetInfo = MATERIAL_PRESETS[brush.material] || MATERIAL_PRESETS.matte;
    this.activeMatBadge.textContent = presetInfo.label;

    document.querySelectorAll('.mat-btn[data-material]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.material === brush.material);
    });

    this.sliderRoughness.value = brush.roughness;
    this.valRoughness.textContent = Number(brush.roughness).toFixed(2);

    this.sliderMetalness.value = brush.metalness;
    this.valMetalness.textContent = Number(brush.metalness).toFixed(2);

    this.sliderOpacity.value = brush.opacity;
    this.valOpacity.textContent = Number(brush.opacity).toFixed(2);

    this.sliderEmissive.value = brush.emissive;
    this.valEmissive.textContent = Number(brush.emissive).toFixed(2);
  }

  updateVoxelCount(count) {
    this.hudVoxelCount.textContent = count.toLocaleString('es-MX');
  }

  updateSelectionUI() {
    const selSize = this.store.selectedKeys.size;
    this.selCountSpan.textContent = selSize;
    const shouldShow = selSize > 0 || this.toolController.activeTool === 'select';
    this.selectionToolbar.classList.toggle('hidden', !shouldShow);
  }

  bindStoreEvents() {
    this.store.on('brush', (brush) => {
      this.syncBrushUI(brush);
    });

    this.store.on('pieceConfig', (config) => {
      this.syncPieceConfigUI(config);
    });

    this.store.on('change', ({ count }) => {
      this.updateVoxelCount(count);
      this.storageManager.evaluateDirtyState(this.projectNameInput.value);
    });

    this.store.on('history', ({ canUndo, canRedo }) => {
      this.btnUndo.disabled = !canUndo;
      this.btnRedo.disabled = !canRedo;
    });

    this.store.on('selection', () => {
      this.updateSelectionUI();
    });

    this.toolController.callbacks.onToolChange = (toolName, meta) => {
      document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tool === toolName);
      });
      this.hudToolLabel.textContent = meta.name;
      this.updateSelectionUI();

      // Mostrar panel de opciones de plano solo cuando la herramienta es 'box'
      this.boxPlanePanel?.classList.toggle('hidden', toolName !== 'box');

      if (toolName === 'ai') {
        this.inspectorStandardView?.classList.add('hidden');
        this.inspectorAiView?.classList.remove('hidden');
        this.panelRight?.classList.add('ai-mode-active');
        document.body.classList.add('ai-panel-active');

        // Desplegar panel si estaba colapsado
        if (this.panelRight?.classList.contains('is-collapsed')) {
          this.panelRight.classList.remove('is-collapsed');
          const tabRight = document.getElementById('tab-right');
          if (tabRight) {
            tabRight.classList.remove('is-collapsed');
            tabRight.setAttribute('aria-expanded', 'true');
          }
        }
        setTimeout(() => this.aiPromptInput?.focus(), 80);
      } else {
        this.inspectorStandardView?.classList.remove('hidden');
        this.inspectorAiView?.classList.add('hidden');
        this.panelRight?.classList.remove('ai-mode-active');
        document.body.classList.remove('ai-panel-active');
      }

      if (toolName !== 'select' && this.store.selectedKeys.size > 0) {
        this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
      }
    };

    this.toolController.callbacks.onShapeOpChange = (op) => {
      document.querySelectorAll('.op-btn[data-op]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.op === op);
      });
    };

    this.toolController.callbacks.onBoxPlaneModeChange = (mode) => {
      document.querySelectorAll('.plane-btn[data-plane]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.plane === mode);
      });
    };

    this.toolController.callbacks.onDragFeedback = (feedback) => {
      if (feedback && feedback.tool === 'box') {
        const thicknessInfo = feedback.extraThickness !== 0
          ? ` · Grosor ${Math.abs(feedback.extraThickness) + 1}`
          : '';
        this.hudToolLabel.textContent = `CAJA: ${feedback.planeName.toUpperCase()} (${feedback.sizeX}×${feedback.sizeY}×${feedback.sizeZ}${thicknessInfo})`;
      } else {
        const meta = TOOL_METADATA[this.toolController.activeTool];
        if (meta) {
          this.hudToolLabel.textContent = meta.name;
        }
      }
    };

    this.toolController.callbacks.onCursorMove = (coord) => {
      this.coordX.textContent = coord.x;
      this.coordY.textContent = coord.y;
      this.coordZ.textContent = coord.z;
    };

    this.toolController.callbacks.onToast = (msg) => this.showToast(msg);
  }

  bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      // No interceptar si el foco está en un campo de texto o textarea (salvo Ctrl+S)
      if (
        (e.target.tagName === 'INPUT' && ['text', 'number', 'password'].includes(e.target.type)) ||
        e.target.tagName === 'TEXTAREA'
      ) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          this.storageManager.saveActiveProject(this.projectNameInput.value);
          e.target.blur();
        }
        return;
      }

      const key = e.key.toLowerCase();

      // Si el Modo Jugar está activo, no interceptar atajos de modelado (salvo Escape o G para salir)
      if (this.playerController && this.playerController.isActive) {
        if (key === 'escape' || key === 'g') {
          e.preventDefault();
          this.exitPlayMode();
        }
        return;
      }

      // Alternar Modo Jugar con tecla 'G'
      if (key === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        this.enterPlayMode();
        return;
      }

      // Atajos con Ctrl / Cmd
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          if (this.store.undo()) {
            this.meshBuilder.rebuild();
            this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
          }
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          if (this.store.redo()) {
            this.meshBuilder.rebuild();
            this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
          }
          return;
        }
        if (key === 's') {
          e.preventDefault();
          if (e.shiftKey) {
            this.storageManager.exportJSON(this.projectNameInput.value);
          } else {
            this.storageManager.saveActiveProject(this.projectNameInput.value);
          }
          return;
        }
        if (key === 'a') {
          e.preventDefault();
          this.toolController.setTool('select');
          this.store.selectAll();
          this.meshBuilder.rebuildSelectionOverlay();
          return;
        }
        if (key === 'c') {
          if (this.store.selectedKeys.size > 0) {
            e.preventDefault();
            const c = this.store.copySelection();
            this.showToast(`${c} bloques copiados`);
          }
          return;
        }
        if (key === 'v') {
          if (this.store.clipboard.length > 0) {
            e.preventDefault();
            if (this.store.pasteSelection()) {
              this.meshBuilder.rebuild();
              this.showToast('Selección pegada');
            }
          }
          return;
        }
        if (key === 'd') {
          if (this.store.selectedKeys.size > 0) {
            e.preventDefault();
            if (this.store.cloneSelection()) {
              this.meshBuilder.rebuild();
              this.showToast('Selección clonada');
            }
          }
          return;
        }
      }

      // Alternar modal de ayuda con tecla 'H' o '?'
      if (key === 'h' || (e.shiftKey && key === '?')) {
        e.preventDefault();
        this.toggleHelpModal();
        return;
      }

      // Alternar entre Cámara Órbita y Cámara Libre con tecla 'K'
      if (key === 'k') {
        e.preventDefault();
        this.toggleCameraMode();
        return;
      }

      // Alternar estilo de giro en Cámara Libre (Pivote vs Juego 3D FPS) con tecla 'J'
      if (key === 'j') {
        e.preventDefault();
        this.toggleFreeLookStyle();
        return;
      }

      // Captura o liberación de ratón para modo Juego 3D con tecla F2
      if (e.key === 'F2') {
        e.preventDefault();
        if (this.sceneManager.cameraNavMode === 'free' && this.sceneManager.freeLookStyle === 'fps') {
          if (this.sceneManager.isPointerLocked) {
            this.sceneManager.exitPointerLock();
          } else {
            this.sceneManager.requestPointerLock();
          }
        }
        return;
      }

      // Alternar Modo Modelar / Estudio Render con Tab
      if (e.key === 'Tab') {
        e.preventDefault();
        this.toggleViewMode();
        return;
      }

      // Escape cierra modales o menús si están abiertos, o limpia selección / arrastre
      if (e.key === 'Escape') {
        if (this.githubSyncModal && !this.githubSyncModal.classList.contains('hidden')) {
          e.preventDefault();
          this.closeGitHubSyncModal();
          return;
        }
        if (this.aiSettingsModal && !this.aiSettingsModal.classList.contains('hidden')) {
          e.preventDefault();
          this.closeAISettingsModal();
          return;
        }
        if (this.confirmModal && !this.confirmModal.classList.contains('hidden')) {
          e.preventDefault();
          this.closeConfirmModal();
          return;
        }
        if (this.projectsMenu && !this.projectsMenu.classList.contains('hidden')) {
          e.preventDefault();
          this.closeProjectsMenu();
          return;
        }
        if (this.helpModal && !this.helpModal.classList.contains('hidden')) {
          e.preventDefault();
          this.closeHelpModal();
          return;
        }
        this.toolController.cancelDrag();
        const hadSelection = this.store.selectedKeys.size > 0;
        this.store.clearSelection();
        this.meshBuilder.rebuildSelectionOverlay();
        if (hadSelection) {
          this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        }
        return;
      }

      // Eliminar selección
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.store.selectedKeys.size > 0) {
          e.preventDefault();
          this.store.deleteSelection();
          this.meshBuilder.rebuild();
          this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        }
        return;
      }

      // Rotar selección activa con 'r', o rotar pieza activa si no hay selección
      if (key === 'r') {
        e.preventDefault();
        if (this.store.selectedKeys.size > 0) {
          this.store.rotateSelection('y');
          this.meshBuilder.rebuild();
          this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
        } else {
          let axis = 'y';
          if (e.altKey) axis = 'z';
          else if (e.shiftKey) axis = 'x';
          this.store.rotateActivePiece(axis);
          if (this.toolController.lastHitInfo) {
            this.meshBuilder.updateGhostPiece(this.toolController.lastHitInfo);
          }
          this.showToast(`Pieza girada 90° en eje ${axis.toUpperCase()}`);
        }
        return;
      }

      // Detección unificada de flechas direccionales y bloque numérico (8, 4, 6, 2, etc.)
      const code = e.code || '';
      const isLeft = code === 'ArrowLeft' || code === 'Numpad4' || (e.key === '4' && code.startsWith('Numpad')) || e.key === 'ArrowLeft';
      const isRight = code === 'ArrowRight' || code === 'Numpad6' || (e.key === '6' && code.startsWith('Numpad')) || e.key === 'ArrowRight';
      const isUp = code === 'ArrowUp' || code === 'Numpad8' || (e.key === '8' && code.startsWith('Numpad')) || e.key === 'ArrowUp';
      const isDown = code === 'ArrowDown' || code === 'Numpad2' || (e.key === '2' && code.startsWith('Numpad')) || e.key === 'ArrowDown';

      const isZoomIn = code === 'Numpad9' || (e.key === '9' && code.startsWith('Numpad')) || e.key === 'PageUp';
      const isZoomOut = code === 'Numpad3' || (e.key === '3' && code.startsWith('Numpad')) || e.key === 'PageDown';

      const isCenter = code === 'Numpad5' || (e.key === '5' && code.startsWith('Numpad')) || key === 'c';
      const isFront = code === 'Numpad1' || (e.key === '1' && code.startsWith('Numpad'));
      const isTop = code === 'Numpad7' || (e.key === '7' && code.startsWith('Numpad'));
      const isToggleProj = code === 'Numpad0' || (e.key === '0' && code.startsWith('Numpad'));

      // Si el usuario mantiene Alt mientras tiene vóxeles seleccionados, desplazar los bloques
      if (e.altKey && this.store.selectedKeys.size > 0) {
        if (isLeft) {
          e.preventDefault();
          if (this.store.translateSelection(-1, 0, 0)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(-1, 0, 0, true);
          }
          return;
        }
        if (isRight) {
          e.preventDefault();
          if (this.store.translateSelection(1, 0, 0)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(1, 0, 0, true);
          }
          return;
        }
        if (isUp) {
          e.preventDefault();
          if (this.store.translateSelection(0, 0, -1)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(0, 0, -1, true);
          }
          return;
        }
        if (isDown) {
          e.preventDefault();
          if (this.store.translateSelection(0, 0, 1)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(0, 0, 1, true);
          }
          return;
        }
        if (isZoomIn) {
          e.preventDefault();
          if (this.store.translateSelection(0, 1, 0)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(0, 1, 0, true);
          }
          return;
        }
        if (isZoomOut) {
          e.preventDefault();
          if (this.store.translateSelection(0, -1, 0)) {
            this.meshBuilder.rebuild();
            this.sceneManager.shiftCameraTarget(0, -1, 0, true);
          }
          return;
        }
      }

      // Navegación por el entorno 3D (exclusiva del modo Cámara Libre)
      if (this.sceneManager.cameraNavMode === 'free') {
        const speed = e.shiftKey ? 2.6 : 1.15;
        if (isUp) {
          e.preventDefault();
          this.sceneManager.panCamera(0, speed, 0);
          return;
        }
        if (isDown) {
          e.preventDefault();
          this.sceneManager.panCamera(0, -speed, 0);
          return;
        }
        if (isLeft) {
          e.preventDefault();
          this.sceneManager.panCamera(-speed, 0, 0);
          return;
        }
        if (isRight) {
          e.preventDefault();
          this.sceneManager.panCamera(speed, 0, 0);
          return;
        }
        if (isZoomIn) {
          e.preventDefault();
          this.sceneManager.panCamera(0, 0, speed);
          return;
        }
        if (isZoomOut) {
          e.preventDefault();
          this.sceneManager.panCamera(0, 0, -speed);
          return;
        }
      } else {
        // Modo Cámara Orbital Clásica: la navegación por el entorno está reservada para Cámara Libre
        if (isLeft || isRight || isUp || isDown || isZoomIn || isZoomOut) {
          e.preventDefault();
          const now = Date.now();
          if (!this._lastOrbitNavWarn || now - this._lastOrbitNavWarn > 2600) {
            this._lastOrbitNavWarn = now;
            this.showToast('Modo Orbital Clásico fijo · Presiona K (Cámara Libre) para navegar por el entorno');
          }
          return;
        }
      }

      if (isCenter) {
        e.preventDefault();
        this.sceneManager.frameBounds(this.store.getBoundingBox());
        return;
      }

      if (isFront) {
        e.preventDefault();
        this.sceneManager.setCameraPreset('front', this.store.getBoundingBox().center);
        return;
      }

      if (isTop) {
        e.preventDefault();
        this.sceneManager.setCameraPreset('top', this.store.getBoundingBox().center);
        return;
      }

      if (isToggleProj) {
        e.preventDefault();
        this.btnCameraProj.click();
        return;
      }

      // Alternar modo Agente IA con tecla 'a'
      if (key === 'a' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (this.toolController.activeTool === 'ai') {
          this.toolController.setTool(this._previousTool || 'attach');
        } else {
          this._previousTool = this.toolController.activeTool;
          this.toolController.setTool('ai');
        }
        return;
      }

      // Atajo directo para Caja 3D (U) con alternancia cíclica de plano
      if (key === 'u' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (this.toolController.activeTool === 'box') {
          const modes = ['auto', 'horizontal', 'wall'];
          const currentIndex = modes.indexOf(this.toolController.boxPlaneMode || 'auto');
          const nextMode = modes[(currentIndex + 1) % modes.length];
          this.toolController.setBoxPlaneMode(nextMode);
          const labels = {
            auto: 'Plano Caja: AUTOMÁTICO (Cara / Shift = Pared)',
            horizontal: 'Plano Caja: SUELO / TECHO (X-Z)',
            wall: 'Plano Caja: PARED VERTICAL'
          };
          this.showToast(labels[nextMode] || nextMode);
        } else {
          this.toolController.setTool('box');
        }
        return;
      }

      // Atajos directos de herramientas
      const toolShortcuts = {
        b: 'attach',
        l: 'line',
        o: 'sphere',
        f: 'face',
        v: 'paint',
        q: 'fill',
        e: 'erase',
        i: 'pick',
        s: 'select',
        a: 'ai'
      };

      if (toolShortcuts[key]) {
        this.toolController.setTool(toolShortcuts[key]);
        return;
      }

      if (key === 'p') {
        this.btnCameraProj.click();
      } else if (key === 'c') {
        this.btnCenterView.click();
      }
    });
  }

  bindPanelCollapseTabs() {
    const tabs = document.querySelectorAll('.panel-tab[data-collapse-target]');
    tabs.forEach((tab) => {
      tab.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetId = tab.dataset.collapseTarget;
        const panel = document.getElementById(targetId);
        if (!panel) return;

        const isCollapsed = panel.classList.toggle('is-collapsed');
        tab.classList.toggle('is-collapsed', isCollapsed);
        tab.setAttribute('aria-expanded', String(!isCollapsed));

        if (targetId === 'panel-top' && isCollapsed) {
          this.closeProjectsMenu();
        }
      });
    });
  }

  bindDragAndDrop() {
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });

    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        const lower = (file.name || '').toLowerCase();
        if (lower.endsWith('.vs1') || lower.endsWith('.txt') || lower.endsWith('.json')) {
          this.requestSafeProjectAction('importar el archivo como nuevo proyecto', () => {
            this.storageManager.importFile(file, (loadedName) => {
              this.projectNameInput.value = loadedName;
              this.renderPalette();
            });
          });
        }
      }
    });

    // Proteger el cierre accidental de la pestaña si hay cambios sin guardar en el proyecto activo
    window.addEventListener('beforeunload', (e) => {
      if (this.storageManager.isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // =========================================================================
  // Integración del Agente IA y Chat de Modelado
  // =========================================================================

  bindAIAgentUI() {
    if (this.btnAiOpenSettings) {
      this.btnAiOpenSettings.addEventListener('click', () => {
        this.openAISettingsModal();
      });
    }

    if (this.btnAiClearChat) {
      this.btnAiClearChat.addEventListener('click', () => {
        if (this.aiAgentController.isGenerating || this.isReadingChatFiles) return;
        this.cancelEditingLastUserMessage();
        this.aiAttachments = [];
        this.renderDraftAttachments();
        this.aiAgentController.clearSession();
        this.resetSessionTokens();
        this.resetAIChatMessages();
        this.showToast('Conversación con IA reiniciada');
      });
    }

    if (this.aiSessionTokens) {
      this.aiSessionTokens.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.msg-tokens-badge.is-open').forEach((el) => {
          el.classList.remove('is-open');
        });
        this.aiSessionTokens.classList.toggle('is-open');
      });
    }

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.msg-tokens-badge') && !e.target.closest('.ai-session-tokens-badge')) {
        document.querySelectorAll('.msg-tokens-badge.is-open, .ai-session-tokens-badge.is-open').forEach((el) => {
          el.classList.remove('is-open');
        });
      }
    });

    if (this.btnAiStop) {
      this.btnAiStop.addEventListener('click', () => {
        this.aiAgentController.abortCurrentExecution();
        this.setAIChatStatus('idle', 'Detenido por el usuario');
        this.btnAiStop.classList.add('hidden');
        this.btnAiSend.disabled = false;
        this.showToast('Generación de IA cancelada');
      });
    }

    if (this.aiPromptInput) {
      this.aiPromptInput.addEventListener('paste', (e) => {
        const files = Array.from(e.clipboardData?.files || []);
        if (!files.length) return;
        e.preventDefault();
        this.queueChatFiles(files);
      });
      this.aiPromptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.submitAIPrompt();
        }
      });
    }

    if (this.aiChatForm) {
      this.aiChatForm.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
      });
      this.aiChatForm.addEventListener('drop', (e) => {
        if (!e.dataTransfer?.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        this.queueChatFiles(e.dataTransfer.files);
      });
      this.aiChatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.submitAIPrompt();
      });
    }
    this.btnAiAttach?.addEventListener('click', () => this.aiFileInput?.click());
    this.aiFileInput?.addEventListener('change', () => {
      this.queueChatFiles(this.aiFileInput.files);
      this.aiFileInput.value = '';
    });

    if (this.btnCancelEditMsg) {
      this.btnCancelEditMsg.addEventListener('click', () => {
        this.cancelEditingLastUserMessage();
      });
    }

    // Chips de sugerencia rápida iniciales
    document.querySelectorAll('.ai-chip-prompt').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = chip.dataset.text;
        if (text && this.aiPromptInput) {
          this.aiPromptInput.value = text;
          this.submitAIPrompt();
        }
      });
    });
  }

  formatTokenNumber(num) {
    const val = Number(num) || 0;
    return val.toLocaleString('es-MX');
  }

  updateSessionTokensUI() {
    if (this.aiSessionTokensCount) {
      this.aiSessionTokensCount.textContent = `${this.formatTokenNumber(this.sessionTokens.total)} tok`;
    }
    if (this.aiSessionInputTokens) {
      this.aiSessionInputTokens.textContent = this.formatTokenNumber(this.sessionTokens.input);
    }
    if (this.aiSessionOutputTokens) {
      this.aiSessionOutputTokens.textContent = this.formatTokenNumber(this.sessionTokens.output);
    }
    if (this.aiSessionTotalTokens) {
      this.aiSessionTotalTokens.textContent = `${this.formatTokenNumber(this.sessionTokens.total)} tok`;
    }
  }

  resetSessionTokens() {
    this.sessionTokens = { input: 0, output: 0, total: 0 };
    this.updateSessionTokensUI();
  }

  resetAIChatMessages() {
    this.cancelEditingLastUserMessage();
    this.resetSessionTokens();
    if (!this.aiChatMessages) return;
    this.aiChatMessages.innerHTML = `
      <div class="ai-chat-welcome">
        <p class="welcome-lead"><strong>Asistente de Modelado VOXEL</strong></p>
        <p>Describe lo que deseas construir o modificar. El agente cuenta con herramientas de modelado paramétrico, inspección espacial, anclaje de piezas y renderizado.</p>
        <div class="welcome-hints">
          <span class="hint-title">Prueba diciendo:</span>
          <button type="button" class="ai-chip-prompt" data-text="Construye una torre cilíndrica de 8 bloques de altura con un remate cónico">"Torre cilíndrica con remate cónico"</button>
          <button type="button" class="ai-chip-prompt" data-text="Construye una pirámide escalonada de 5 niveles">"Pirámide escalonada de 5 niveles"</button>
          <button type="button" class="ai-chip-prompt" data-text="Inspecciona el modelo actual y dime cuántas piezas hay">"Inspeccionar modelo actual"</button>
        </div>
      </div>
    `;

    this.aiChatMessages.querySelectorAll('.ai-chip-prompt').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = chip.dataset.text;
        if (text && this.aiPromptInput) {
          this.aiPromptInput.value = text;
          this.submitAIPrompt();
        }
      });
    });
  }

  setAIChatStatus(state, label) {
    if (!this.aiStatusIndicator || !this.aiStatusText) return;
    this.aiStatusIndicator.className = `ai-status-indicator ${state}`;
    this.aiStatusText.textContent = label;
  }

  updateAIModelPill() {
    if (!this.aiActiveModelPill) return;
    const config = this.aiProviderService.getConfig();
    const isGoogle = config.activeProvider === 'google';
    const model = isGoogle ? config.googleModel : config.openrouterModel;
    const shortName = (model || '').split('/').pop().replace('gemini-', 'G-');
    this.aiActiveModelPill.textContent = `${isGoogle ? 'Gemini' : 'OR'}: ${shortName}`;
    this.aiActiveModelPill.title = `Proveedor: ${isGoogle ? 'Google AI Studio' : 'OpenRouter'}\nModelo: ${model}`;
  }

  /**
   * Construye un elemento de mensaje para el chat con acciones de Copiar y Editar
   */
  createChatMessageElement(role, roleLabel, rawText = '') {
    const msgEl = document.createElement('div');
    msgEl.className = `chat-msg chat-msg-${role}`;
    msgEl.dataset.rawText = rawText;

    const headerEl = document.createElement('div');
    headerEl.className = 'chat-msg-header';

    const roleSpan = document.createElement('span');
    roleSpan.className = 'chat-msg-role';
    roleSpan.textContent = roleLabel;
    headerEl.appendChild(roleSpan);

    const actionsEl = document.createElement('div');
    actionsEl.className = 'chat-msg-actions';

    // Botón de Edición (únicamente en mensajes del usuario)
    if (role === 'user') {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-msg-action btn-msg-edit';
      editBtn.title = 'Editar mensaje (reiniciar turno)';
      editBtn.innerHTML = `
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
        </svg>
        <span>Editar</span>
      `;
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.startEditingLastUserMessage(msgEl);
      });
      actionsEl.appendChild(editBtn);
    }

    // Botón de Copiar (disponible en todos los mensajes)
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-msg-action btn-msg-copy';
    copyBtn.title = 'Copiar mensaje al portapapeles';
    copyBtn.innerHTML = `
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
      <span>Copiar</span>
    `;
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.copyMessageText(copyBtn, msgEl.dataset.rawText || '');
    });

    if (role === 'assistant') {
      const tokenBadge = document.createElement('div');
      tokenBadge.className = 'msg-tokens-badge hidden';
      tokenBadge.tabIndex = 0;
      tokenBadge.role = 'button';
      tokenBadge.title = 'Tokens de este turno (clic o hover para ver desglose)';
      tokenBadge.innerHTML = `
        <span class="msg-tokens-val">0 tok</span>
        <div class="ai-tokens-tooltip">
          <div class="tooltip-header">Consumo de este turno</div>
          <div class="tooltip-row">
            <span class="tooltip-label">Entrada (Prompt):</span>
            <strong class="msg-tokens-in">0</strong>
          </div>
          <div class="tooltip-row">
            <span class="tooltip-label">Salida (Respuesta):</span>
            <strong class="msg-tokens-out">0</strong>
          </div>
          <div class="tooltip-divider"></div>
          <div class="tooltip-row total">
            <span class="tooltip-label">Total del turno:</span>
            <strong class="msg-tokens-tot">0 tok</strong>
          </div>
        </div>
      `;
      tokenBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.msg-tokens-badge.is-open, .ai-session-tokens-badge.is-open').forEach((el) => {
          if (el !== tokenBadge) el.classList.remove('is-open');
        });
        tokenBadge.classList.toggle('is-open');
      });
      actionsEl.appendChild(tokenBadge);
    }

    actionsEl.appendChild(copyBtn);

    headerEl.appendChild(actionsEl);
    msgEl.appendChild(headerEl);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'chat-msg-body';
    if (rawText) {
      bodyEl.innerHTML = MarkdownRenderer.render(rawText);
    }
    msgEl.appendChild(bodyEl);

    if (role === 'assistant') {
      const toolActionsEl = document.createElement('div');
      toolActionsEl.className = 'ai-turn-actions';
      msgEl.appendChild(toolActionsEl);
    }

    return msgEl;
  }

  /**
   * Garantiza que el botón "Editar" esté visible únicamente en el mensaje más reciente del usuario
   */
  updateUserEditButtons() {
    if (!this.aiChatMessages) return;
    const userMsgs = Array.from(this.aiChatMessages.querySelectorAll('.chat-msg-user'));
    userMsgs.forEach((msg, idx) => {
      const isLast = idx === userMsgs.length - 1;
      if (!isLast) delete msg._attachmentFiles;
      const editBtn = msg.querySelector('.btn-msg-edit');
      if (editBtn) {
        editBtn.style.display = isLast ? 'inline-flex' : 'none';
      }
    });
  }

  /**
   * Copia el texto markdown de un mensaje al portapapeles con feedback visual
   */
  async copyMessageText(btnEl, text) {
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }

      btnEl.classList.add('copied');
      btnEl.innerHTML = `
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        <span>Copiado</span>
      `;
      this.showToast('Mensaje copiado al portapapeles');

      setTimeout(() => {
        btnEl.classList.remove('copied');
        btnEl.innerHTML = `
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
          <span>Copiar</span>
        `;
      }, 1600);
    } catch (err) {
      this.showToast('No se pudo copiar el texto');
    }
  }

  /**
   * Inicia el modo de edición para el último mensaje de usuario
   */
  startEditingLastUserMessage(userMsgEl) {
    if (!userMsgEl || this.aiAgentController.isGenerating || this.isReadingChatFiles) return;

    const rawText = userMsgEl.dataset.rawText || '';
    const assistantMsgEl = userMsgEl.nextElementSibling?.classList.contains('chat-msg-assistant')
      ? userMsgEl.nextElementSibling
      : null;

    const hadMutations = assistantMsgEl?._turnHad3DMutations ?? true;

    this.editingTurnState = {
      userMsgEl,
      assistantMsgEl,
      hadMutations
    };
    this.aiAttachments = [...(userMsgEl._attachmentFiles || [])];
    this.renderDraftAttachments();

    if (this.aiEditModeBanner) {
      this.aiEditModeBanner.classList.remove('hidden');
    }
    if (this.aiRevertChangesCheckbox) {
      this.aiRevertChangesCheckbox.checked = hadMutations;
      this.aiRevertChangesCheckbox.disabled = false;
    }
    if (this.aiPromptInput) {
      this.aiPromptInput.value = rawText;
      this.aiPromptInput.focus();
      this.aiPromptInput.setSelectionRange(rawText.length, rawText.length);
    }
    if (this.btnAiSend) {
      const sendSpan = this.btnAiSend.querySelector('span');
      if (sendSpan) sendSpan.textContent = 'Reenviar';
    }
  }

  /**
   * Cancela el modo de edición sin alterar el modelo 3D ni los mensajes
   */
  cancelEditingLastUserMessage() {
    if (this.isReadingChatFiles) return;
    if (this.editingTurnState) {
      this.aiAttachments = [];
      this.renderDraftAttachments();
    }
    this.editingTurnState = null;
    if (this.aiEditModeBanner) {
      this.aiEditModeBanner.classList.add('hidden');
    }
    if (this.aiPromptInput) {
      this.aiPromptInput.value = '';
    }
    if (this.btnAiSend) {
      const sendSpan = this.btnAiSend.querySelector('span');
      if (sendSpan) sendSpan.textContent = 'Enviar';
    }
  }

  queueChatFiles(files) {
    if (this.isReadingChatFiles) return;
    const errors = [];
    for (const file of files) {
      try {
        const attachment = describeChatFile(file);
        const total = this.aiAttachments.reduce((size, item) => size + item.file.size, file.size);
        if (this.aiAttachments.length >= MAX_CHAT_FILES || total > MAX_CHAT_FILE_BYTES) {
          throw new Error('Puedes adjuntar hasta 4 archivos y 2.5 MiB en total.');
        }
        this.aiAttachments.push(attachment);
      } catch (error) {
        errors.push(`${file.name || 'Adjunto'}: ${error.message}`);
      }
    }
    this.renderDraftAttachments(errors.join(' '));
  }

  renderDraftAttachments(error = '') {
    if (!this.aiAttachmentList || !this.aiAttachmentError) return;
    this.aiAttachmentList.replaceChildren();
    for (const [index, attachment] of this.aiAttachments.entries()) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = attachment.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-icon btn-msg-action';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Quitar ${attachment.name}`);
      remove.addEventListener('click', () => {
        if (this.isReadingChatFiles) return;
        this.aiAttachments.splice(index, 1);
        this.renderDraftAttachments();
      });
      item.append(name, remove);
      this.aiAttachmentList.append(item);
    }
    this.aiAttachmentList.classList.toggle('hidden', !this.aiAttachments.length);
    this.aiAttachmentError.textContent = error;
    this.aiAttachmentError.classList.toggle('hidden', !error);
  }

  async submitAIPrompt() {
    if (!this.aiPromptInput || this.isReadingChatFiles || this.aiAgentController.isGenerating) return;
    const prompt = this.aiPromptInput.value.trim();
    if (!prompt && !this.aiAttachments.length) return;

    if (!this.githubSyncService.isAuthenticated()) {
      this.showToast('Desbloquea la sesión de propietario para usar la IA.');
      this.openGitHubSyncModal();
      return;
    }

    const files = [...this.aiAttachments];
    let attachments = [];
    if (files.length) {
      this.isReadingChatFiles = true;
      this.btnAiSend.disabled = true;
      try {
        attachments = await Promise.all(files.map(readChatFile));
      } catch {
        this.renderDraftAttachments('No se pudo leer un adjunto. Comprueba que los archivos de texto estén en UTF-8.');
        this.btnAiSend.disabled = false;
        return;
      } finally {
        this.isReadingChatFiles = false;
      }
    }
    this.aiAttachments = [];
    this.renderDraftAttachments();

    // Si estamos en modo de edición del último mensaje:
    if (this.editingTurnState) {
      const shouldRevert = this.aiRevertChangesCheckbox ? this.aiRevertChangesCheckbox.checked : true;
      const hadMutations = this.editingTurnState.hadMutations;

      if (shouldRevert && hadMutations) {
        if (this.store.undo()) {
          this.meshBuilder.rebuild();
          this.updateVoxelCount(this.store.voxels.size);
          this.sceneManager.recenterTargetSmooth(this.store.getBoundingBox().center);
          this.showToast('Cambios 3D anteriores revertidos');
        }
      }

      // Remover del DOM las burbujas previas
      if (this.editingTurnState.userMsgEl) {
        this.editingTurnState.userMsgEl.remove();
      }
      if (this.editingTurnState.assistantMsgEl) {
        this.editingTurnState.assistantMsgEl.remove();
      }

      // Remover del historial conversacional en memoria
      this.aiAgentController.popLastExchange();

      this.cancelEditingLastUserMessage();
    }

    this.aiPromptInput.value = '';
    this.btnAiSend.disabled = true;
    this.btnAiStop.classList.remove('hidden');

    // Remover bienvenida si es el primer mensaje
    const welcome = this.aiChatMessages.querySelector('.ai-chat-welcome');
    if (welcome) {
      welcome.remove();
    }

    // Burbuja del usuario con acciones
    const userMsg = this.createChatMessageElement('user', 'TÚ', prompt);
    if (files.length) {
      const names = document.createElement('ul');
      names.className = 'ai-attachments';
      names.setAttribute('aria-label', 'Archivos adjuntos al mensaje');
      for (const file of files) {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = file.name;
        li.append(name);
        names.append(li);
      }
      userMsg.append(names);
      userMsg._attachmentFiles = files;
    }
    this.aiChatMessages.appendChild(userMsg);
    this.updateUserEditButtons();

    // Burbuja del asistente con acciones y Markdown
    const config = this.aiProviderService.getConfig();
    const roleLabel = config.activeProvider === 'google' ? 'GEMINI' : 'OPENROUTER';
    const activeModelName = config.activeProvider === 'google' ? config.googleModel : config.openrouterModel;
    const assistantMsg = this.createChatMessageElement('assistant', `${roleLabel} (${activeModelName})`, '');
    this.aiChatMessages.appendChild(assistantMsg);
    this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;

    const bodyEl = assistantMsg.querySelector('.chat-msg-body');
    const actionsEl = assistantMsg.querySelector('.ai-turn-actions');

    // Indicador dinámico de progreso y cronómetro dentro de la propia burbuja
    const statusIndicatorEl = document.createElement('div');
    statusIndicatorEl.className = 'ai-msg-status-indicator';
    statusIndicatorEl.innerHTML = `
      <div class="ai-status-pulse"></div>
      <div class="ai-status-content">
        <span class="ai-status-phase-text">Enviando contexto 3D y conectando con el modelo...</span>
        <span class="ai-status-timer">(0s)</span>
      </div>
    `;
    assistantMsg.insertBefore(statusIndicatorEl, bodyEl);

    let elapsedSec = 0;
    let currentStep = 1;
    let totalSteps = config.governor?.maxIterations || 4;
    let isExecutingTool = false;
    let activeToolName = '';
    let retryAt = 0;
    let waitSource = '';

    const updateStatusUI = () => {
      const timerSpan = statusIndicatorEl.querySelector('.ai-status-timer');
      const phaseSpan = statusIndicatorEl.querySelector('.ai-status-phase-text');
      if (timerSpan) timerSpan.textContent = `(${elapsedSec}s)`;

      if (retryAt) {
        const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
        const text = `Esperando ${seconds} s · ${waitSource}`;
        if (phaseSpan) phaseSpan.textContent = text;
        this.setAIChatStatus('thinking', text);
      } else if (isExecutingTool) {
        const text = `Ejecutando herramienta 3D: ${activeToolName}...`;
        if (phaseSpan) phaseSpan.textContent = text;
        this.setAIChatStatus('executing', `Paso ${currentStep}/${totalSteps}: ${activeToolName} (${elapsedSec}s)`);
      } else {
        let phrase = 'Razonando solución espacial...';
        if (elapsedSec < 3) {
          phrase = 'Enviando contexto 3D y conectando con el modelo...';
        } else if (elapsedSec < 8) {
          phrase = 'El modelo está razonando la estructura y proporciones...';
        } else if (elapsedSec < 15) {
          phrase = 'Calculando volúmenes, cotas y coordenadas espaciales...';
        } else if (elapsedSec < 25) {
          phrase = 'Estructurando operaciones de modelado y anclaje 3D...';
        } else {
          phrase = 'Finalizando procesamiento de alta precisión...';
        }
        if (phaseSpan) phaseSpan.textContent = phrase;
        this.setAIChatStatus('thinking', `Paso ${currentStep}/${totalSteps}: ${phrase} (${elapsedSec}s)`);
      }
    };

    const reportWait = (seconds, source) => {
      retryAt = seconds ? Date.now() + seconds * 1000 : 0;
      waitSource = source;
      updateStatusUI();
    };
    this.aiProviderService.onRateLimitWait = reportWait;
    updateStatusUI();

    const heartbeatInterval = setInterval(() => {
      elapsedSec++;
      updateStatusUI();
    }, 1000);

    try {
      const result = await this.aiAgentController.processUserInstruction(prompt, {
        onStepStart: (step, maxSteps) => {
          currentStep = step;
          totalSteps = maxSteps;
          isExecutingTool = false;
          updateStatusUI();
        },
        onThoughts: (thoughtsText) => {
          if (!thoughtsText) return;
          let thoughtsEl = assistantMsg.querySelector('.ai-thoughts-block');
          if (!thoughtsEl) {
            thoughtsEl = document.createElement('details');
            thoughtsEl.className = 'ai-thoughts-block';
            thoughtsEl.open = true;
            assistantMsg.insertBefore(thoughtsEl, bodyEl);
          }
          const wordCount = thoughtsText.trim().split(/\s+/).filter(Boolean).length;
          thoughtsEl.innerHTML = `
            <summary>
              <span class="ai-thoughts-badge">💭 PROCESO DE RAZONAMIENTO (${wordCount} palabras)</span>
            </summary>
            <div class="ai-thoughts-content">${this.escapeHtml(thoughtsText)}</div>
          `;
          this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;
        },
        onToolCall: (name, args, callId) => {
          isExecutingTool = true;
          activeToolName = name;
          updateStatusUI();

          const card = document.createElement('div');
          card.className = 'tool-action-card is-running';
          if (callId) card.dataset.callId = callId;
          let summary = '';
          try {
            summary = this.formatToolSummary(name, args);
          } catch {
            summary = `Operación ${name}`;
          }
          card.innerHTML = `
            <div class="tool-action-header">
              <span class="tool-action-name">⚙️ ${this.escapeHtml(name)}</span>
              <span class="tool-action-badge running">Ejecutando...</span>
            </div>
            <span class="tool-action-summary">${this.escapeHtml(summary)}</span>
          `;
          actionsEl.appendChild(card);
          this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;
        },
        onToolResult: (name, res, callId) => {
          isExecutingTool = false;
          updateStatusUI();

          let card = callId ? actionsEl.querySelector(`[data-call-id="${callId}"]`) : null;
          if (!card) {
            const runningCards = actionsEl.querySelectorAll('.tool-action-card.is-running');
            if (runningCards.length > 0) card = runningCards[runningCards.length - 1];
          }

          if (card) {
            card.classList.remove('is-running');
            const isOk = res && res.success !== false && !res.error;
            card.classList.add(isOk ? 'is-done' : 'is-error');

            const badge = card.querySelector('.tool-action-badge');
            if (badge) {
              badge.className = `tool-action-badge ${isOk ? 'done' : 'error'}`;
              badge.textContent = isOk ? '✓ Completada' : '✕ Error';
            }

            const summaryEl = card.querySelector('.tool-action-summary');
            if (summaryEl) {
              if (res && res.error) {
                summaryEl.textContent += ` — Error: ${res.error}`;
              } else if (name === 'build_vs1_structure' && res && res.placedPiecesCount) {
                summaryEl.textContent = `✓ Colocadas ${res.placedPiecesCount} piezas (Total en escena: ${res.newTotalPieces})`;
              } else if (name === 'inspect_scene' && res && res.totalPiecesInScene !== undefined) {
                summaryEl.textContent = `✓ Radiografía obtenida (${res.totalPiecesInScene} piezas detectadas)`;
              } else if (name === 'configure_studio_and_camera' && res?.appliedSettings) {
                const applied = res.appliedSettings;
                const summary = [];
                if (applied.enableBloom !== undefined) summary.push(`Bloom: ${applied.enableBloom ? 'activo' : 'apagado'}`);
                if (applied.sunIntensity !== undefined) summary.push(`Intensidad: ${applied.sunIntensity.toFixed(1)}`);
                if (applied.projection) summary.push(applied.projection === 'orthographic' ? 'Ortográfica' : 'Perspectiva');
                if (summary.length) summaryEl.textContent = summary.join(' · ');
              }
            }
          }
          this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;
        },
        onChunk: (text) => {
          assistantMsg.dataset.rawText = text;
          bodyEl.innerHTML = MarkdownRenderer.render(text);
          this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;
        },
        onDone: ({ finalMessage, stepsCount, turnHad3DMutations, error, usage }) => {
          clearInterval(heartbeatInterval);
          if (statusIndicatorEl && statusIndicatorEl.parentNode) {
            statusIndicatorEl.remove();
          }

          const thoughtsEl = assistantMsg.querySelector('.ai-thoughts-block');
          if (thoughtsEl && finalMessage) {
            thoughtsEl.open = false;
          }

          assistantMsg._turnHad3DMutations = Boolean(turnHad3DMutations);
          if (finalMessage) {
            assistantMsg.dataset.rawText = finalMessage;
            bodyEl.innerHTML = MarkdownRenderer.render(finalMessage);
          }
          if (error && (!finalMessage || !finalMessage.includes(error))) {
            const errDiv = document.createElement('div');
            errDiv.style.color = '#ef4444';
            errDiv.style.marginTop = '6px';
            errDiv.style.fontWeight = '600';
            errDiv.textContent = `Aviso: ${error}`;
            assistantMsg.appendChild(errDiv);
          }

          // Telemetría de tokens del turno y sesión
          const turnUsage = usage || assistantMsg._usage;
          if (turnUsage && (turnUsage.totalTokens > 0 || turnUsage.inputTokens > 0)) {
            const tokenBadge = assistantMsg.querySelector('.msg-tokens-badge');
            if (tokenBadge) {
              const valEl = tokenBadge.querySelector('.msg-tokens-val');
              const inEl = tokenBadge.querySelector('.msg-tokens-in');
              const outEl = tokenBadge.querySelector('.msg-tokens-out');
              const totEl = tokenBadge.querySelector('.msg-tokens-tot');

              if (valEl) valEl.textContent = `${this.formatTokenNumber(turnUsage.totalTokens)} tok`;
              if (inEl) inEl.textContent = this.formatTokenNumber(turnUsage.inputTokens);
              if (outEl) outEl.textContent = this.formatTokenNumber(turnUsage.outputTokens);
              if (totEl) totEl.textContent = `${this.formatTokenNumber(turnUsage.totalTokens)} tok`;
              tokenBadge.classList.remove('hidden');
            }

            this.sessionTokens.input += turnUsage.inputTokens || 0;
            this.sessionTokens.output += turnUsage.outputTokens || 0;
            this.sessionTokens.total += turnUsage.totalTokens || (turnUsage.inputTokens + turnUsage.outputTokens);
            this.updateSessionTokensUI();
          }

          this.updateUserEditButtons();
        }
      }, attachments);

      this.setAIChatStatus('idle', 'Listo');
      this.meshBuilder.rebuild();
      this.updateVoxelCount(this.store.voxels.size);
    } catch (err) {
      clearInterval(heartbeatInterval);
      if (statusIndicatorEl && statusIndicatorEl.parentNode) {
        statusIndicatorEl.remove();
      }
      this.setAIChatStatus('error', err.status === 429 ? 'Límite de solicitudes' : 'Error en ejecución');
      const errText = `Error: ${err.message || 'Fallo de comunicación con el modelo'}`;
      if (!bodyEl.textContent) {
        assistantMsg.dataset.rawText = errText;
        bodyEl.innerHTML = MarkdownRenderer.render(errText);
      } else if (!bodyEl.textContent.includes(err.message)) {
        const full = (assistantMsg.dataset.rawText || '') + '\n\n' + errText;
        assistantMsg.dataset.rawText = full;
        bodyEl.innerHTML = MarkdownRenderer.render(full);
      }

      const turnUsage = assistantMsg.usage;
      if (turnUsage && (turnUsage.totalTokens > 0 || turnUsage.inputTokens > 0)) {
        const tokenBadge = assistantMsg.querySelector('.msg-tokens-badge');
        if (tokenBadge) {
          const valEl = tokenBadge.querySelector('.msg-tokens-val');
          const inEl = tokenBadge.querySelector('.msg-tokens-in');
          const outEl = tokenBadge.querySelector('.msg-tokens-out');
          const totEl = tokenBadge.querySelector('.msg-tokens-tot');

          if (valEl) valEl.textContent = `${this.formatTokenNumber(turnUsage.totalTokens)} tok`;
          if (inEl) inEl.textContent = this.formatTokenNumber(turnUsage.inputTokens);
          if (outEl) outEl.textContent = this.formatTokenNumber(turnUsage.outputTokens);
          if (totEl) totEl.textContent = `${this.formatTokenNumber(turnUsage.totalTokens)} tok`;
          tokenBadge.classList.remove('hidden');
        }
        this.sessionTokens.input += turnUsage.inputTokens || 0;
        this.sessionTokens.output += turnUsage.outputTokens || 0;
        this.sessionTokens.total += turnUsage.totalTokens || (turnUsage.inputTokens + turnUsage.outputTokens);
        this.updateSessionTokensUI();
      }
      this.updateUserEditButtons();
    } finally {
      clearInterval(heartbeatInterval);
      if (this.aiProviderService.onRateLimitWait === reportWait) this.aiProviderService.onRateLimitWait = null;
      if (statusIndicatorEl && statusIndicatorEl.parentNode) {
        statusIndicatorEl.remove();
      }
      this.btnAiSend.disabled = false;
      this.btnAiStop.classList.add('hidden');
      this.aiChatMessages.scrollTop = this.aiChatMessages.scrollHeight;
      this.updateUserEditButtons();
    }
  }

  formatToolSummary(name, args) {
    if (!args) return '';
    try {
      const fmtVec = (v) => {
        if (!v) return '';
        if (Array.isArray(v)) return v.join(',');
        if (typeof v === 'object') return `${v.x ?? v.width ?? '?'},${v.y ?? v.height ?? '?'},${v.z ?? v.depth ?? '?'}`;
        return String(v);
      };

      const fmtDims = (d) => {
        if (!d) return '';
        if (Array.isArray(d)) return d.join('×');
        if (typeof d === 'object') {
          const w = d.width ?? d.w ?? d.x ?? '?';
          const h = d.height ?? d.h ?? d.y ?? '?';
          const dep = d.depth ?? d.d ?? d.z ?? '?';
          return `${w}×${h}×${dep}`;
        }
        return String(d);
      };

      switch (name) {
        case 'build_vs1_structure': {
          const vs1 = args.vs1_text || args.vs1 || '';
          const linesCount = vs1 ? vs1.trim().split(/\r?\n/).length : 0;
          const clear = args.clear_first ? ' (reemplazar lienzo)' : '';
          return `Construcción masiva VS1 (${linesCount} líneas de cajas)${clear}`;
        }
        case 'place_pieces_batch': {
          const count = Array.isArray(args.pieces) ? args.pieces.length : 0;
          return `${count} pieza(s) (${args.shape || 'cubo'}) con anclaje ${args.anchor || 'base'}`;
        }
        case 'build_parametric_primitive': {
          const prim = args.primitive_type || 'caja';
          const dims = fmtDims(args.dimensions);
          return `Primitiva: ${prim}${dims ? ` [${dims}]` : ''}`;
        }
        case 'draw_line_3d': {
          const s = fmtVec(args.start);
          const e = fmtVec(args.end);
          return `Línea de [${s}] a [${e}] (${args.shape || 'cubo'})`;
        }
        case 'modify_pieces': {
          const count = Array.isArray(args.piece_ids) ? args.piece_ids.length : (Array.isArray(args.keys) ? args.keys.length : null);
          return `Modificar ${count !== null ? `${count} piezas` : 'región / piezas'}`;
        }
        case 'remove_pieces': {
          const count = Array.isArray(args.piece_ids) ? args.piece_ids.length : (Array.isArray(args.keys) ? args.keys.length : 0);
          return `Eliminar ${count > 0 ? `${count} piezas` : 'piezas por filtro'}`;
        }
        case 'extrude_face': {
          const dir = fmtVec(args.normal_dir || args.face_direction);
          return `Extrusión normal [${dir}] (${args.steps > 0 ? '+' : ''}${args.steps ?? 1} capas)`;
        }
        case 'flood_fill_3d': {
          const coord = fmtVec(args.origin_coord || args.coord);
          return `Relleno continuo en [${coord}]`;
        }
        case 'configure_studio_and_camera': {
          return `Cámara: ${args.camera_preset || 'actual'} | Sol: ${args.sun_intensity ?? 'sin cambio'}`;
        }
        case 'configure_symmetry_and_palette': {
          return `Paleta: ${args.palette?.length ? `${args.palette.length} colores` : 'simetría'}`;
        }
        case 'inspect_scene': {
          return `Inspección del volumen 3D`;
        }
        default:
          return JSON.stringify(args).slice(0, 60);
      }
    } catch {
      return `Herramienta ${name}`;
    }
  }

  // =========================================================================
  // Modal de Ajustes de Proveedor y Gobernador de Cuota
  // =========================================================================

  bindAISettingsModal() {
    if (this.btnCloseAiSettings) {
      this.btnCloseAiSettings.addEventListener('click', () => this.closeAISettingsModal());
    }
    if (this.btnAiCancelSettings) {
      this.btnAiCancelSettings.addEventListener('click', () => this.closeAISettingsModal());
    }

    if (this.aiSettingsModal) {
      this.aiSettingsModal.addEventListener('click', (e) => {
        if (e.target === this.aiSettingsModal) {
          this.closeAISettingsModal();
        }
      });
    }

    // Conmutador de Pestañas de Proveedor (Google vs OpenRouter)
    document.querySelectorAll('.ai-tab-btn[data-provider]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const provider = tabBtn.dataset.provider;
        this.selectAISettingsProvider(provider);
      });
    });

    // Botones de mostrar / ocultar contraseñas
    document.querySelectorAll('.btn-toggle-visibility[data-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.target;
        const targetInput = document.getElementById(targetId);
        if (!targetInput) return;
        targetInput.type = targetInput.type === 'password' ? 'text' : 'password';
      });
    });

    // Chips de sugerencia de modelo
    document.querySelectorAll('.model-chip[data-target]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const targetId = chip.dataset.target;
        const targetInput = document.getElementById(targetId);
        if (targetInput && chip.dataset.val) {
          targetInput.value = chip.dataset.val;
        }
      });
    });

    // Botón "Validar Conexión"
    if (this.btnAiValidateConn) {
      this.btnAiValidateConn.addEventListener('click', async () => {
        await this.handleValidateConnection(false);
      });
    }

    // Botón "Validar y Guardar"
    if (this.btnAiValidateSave) {
      this.btnAiValidateSave.addEventListener('click', async () => {
        await this.handleValidateConnection(true);
      });
    }

    // Botón "Guardar"
    if (this.btnAiSaveSettings) {
      this.btnAiSaveSettings.addEventListener('click', () => {
        if (!this.saveAISettingsFromForm()) return;
        this.showToast('Ajustes de IA guardados');
        this.closeAISettingsModal();
      });
    }
  }

  selectAISettingsProvider(provider) {
    this._modalActiveProvider = provider;
    document.querySelectorAll('.ai-tab-btn[data-provider]').forEach((btn) => {
      const isMatch = btn.dataset.provider === provider;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', String(isMatch));
    });

    if (provider === 'google') {
      this.aiTabGoogle?.classList.remove('hidden');
      this.aiTabOpenrouter?.classList.add('hidden');
    } else {
      this.aiTabOpenrouter?.classList.remove('hidden');
      this.aiTabGoogle?.classList.add('hidden');
    }
  }

  openAISettingsModal() {
    if (!this.aiSettingsModal) return;
    const config = this.aiProviderService.getConfig();

    this.selectAISettingsProvider(config.activeProvider || 'google');

    if (this.aiGoogleModel) this.aiGoogleModel.value = config.googleModel || GEMINI_MODELS[0];
    if (this.aiOpenrouterModel) this.aiOpenrouterModel.value = config.openrouterModel || 'google/gemini-2.5-flash';

    if (this.aiGovMode) this.aiGovMode.value = config.governor.mode || 'multistep';
    if (this.aiGovMaxIterations) this.aiGovMaxIterations.value = config.governor.maxIterations || 10;
    if (this.aiGovRpm) this.aiGovRpm.value = config.governor.rpm || 15;
    if (this.aiGovMinDelay) this.aiGovMinDelay.value = config.governor.minDelayMs || 1000;
    if (this.aiGovSlidingWindow) this.aiGovSlidingWindow.value = config.governor.slidingWindow || 4;
    if (this.aiGovAutoRetry) this.aiGovAutoRetry.checked = config.governor.autoRetry429 !== false;

    if (this.aiValidationStatusBox) {
      this.aiValidationStatusBox.className = 'ai-validation-box hidden';
    }

    this.aiSettingsModal.classList.remove('hidden');
  }

  closeAISettingsModal() {
    if (this.aiSettingsModal) {
      this.aiSettingsModal.classList.add('hidden');
    }
  }

  saveAISettingsFromForm() {
    const activeProvider = this._modalActiveProvider || 'google';
    const googleModel = this.aiGoogleModel?.value || GEMINI_MODELS[0];
    const openrouterModel = (this.aiOpenrouterModel?.value || '').trim();
    const modelError = activeProvider === 'openrouter' && openRouterChatModelError(openrouterModel);
    if (modelError) {
      this.showValidationBox('error', 'Modelo de OpenRouter', modelError);
      return false;
    }

    const governor = {
      mode: this.aiGovMode?.value || 'multistep',
      maxIterations: parseInt(this.aiGovMaxIterations?.value, 10) || 10,
      rpm: parseInt(this.aiGovRpm?.value, 10) || 15,
      minDelayMs: parseInt(this.aiGovMinDelay?.value, 10) || 1000,
      slidingWindow: parseInt(this.aiGovSlidingWindow?.value, 10) || 4,
      autoRetry429: !!this.aiGovAutoRetry?.checked
    };

    this.aiProviderService.saveConfig({
      activeProvider,
      googleModel,
      openrouterModel: openrouterModel || 'google/gemini-2.5-flash',
      governor
    });

    this.updateAIModelPill();
    return true;
  }

  async handleValidateConnection(saveOnSuccess = false) {
    const provider = this._modalActiveProvider || 'google';
    const isGoogle = provider === 'google';
    const model = isGoogle ? (this.aiGoogleModel?.value || '').trim() : (this.aiOpenrouterModel?.value || '').trim();


    this.showValidationBox('testing', 'Validando conexión...', `Enviando ping de prueba a ${model}...`);
    if (this.btnAiValidateConn) this.btnAiValidateConn.disabled = true;
    if (this.btnAiValidateSave) this.btnAiValidateSave.disabled = true;

    try {
      const res = await this.aiProviderService.validateConnection({ provider, model });
      if (res.ok) {
        this.showValidationBox(
          'success',
          '¡Conexión verificada con éxito!',
          `Modelo: ${res.model} · Latencia: ${res.latencyMs} ms · Proveedor: ${isGoogle ? 'Google AI Studio' : 'OpenRouter'}`
        );

        if (saveOnSuccess && this.saveAISettingsFromForm()) {
          this.showToast('Conexión validada y configuración guardada');
          setTimeout(() => {
            this.closeAISettingsModal();
          }, 800);
        }
      } else {
        this.showValidationBox('error', 'Error de conexión', res.error || 'No se pudo verificar la conexión.');
      }
    } catch (err) {
      this.showValidationBox('error', 'Fallo de red', err.message || 'Error desconocido');
    } finally {
      if (this.btnAiValidateConn) this.btnAiValidateConn.disabled = false;
      if (this.btnAiValidateSave) this.btnAiValidateSave.disabled = false;
    }
  }

  showValidationBox(state, title, msg) {
    if (!this.aiValidationStatusBox) return;
    this.aiValidationStatusBox.className = `ai-validation-box ${state}`;
    if (this.aiValidationTitle) this.aiValidationTitle.textContent = title;
    if (this.aiValidationMsg) this.aiValidationMsg.textContent = msg;
  }

  // ============================================================================
  // MÓDULO DE RESPALDO Y SINCRONIZACIÓN EN GITHUB
  // ============================================================================

  bindGitHubSync() {
    if (!this.githubSyncService) return;

    // Botón de 1 clic en la barra superior
    if (this.btnCloudSync) {
      this.btnCloudSync.addEventListener('click', () => {
        if (!this.githubSyncService.isAuthenticated()) {
          this.openGitHubSyncModal();
        } else {
          this.githubSyncService.sync();
        }
      });
    }

    // Botón de ajustes en la barra superior
    if (this.btnCloudSyncSettings) {
      this.btnCloudSyncSettings.addEventListener('click', () => {
        this.openGitHubSyncModal();
      });
    }

    // Botones de cierre del modal
    if (this.btnCloseSyncModal) {
      this.btnCloseSyncModal.addEventListener('click', () => this.closeGitHubSyncModal());
    }
    if (this.btnSyncDismiss) {
      this.btnSyncDismiss.addEventListener('click', () => this.closeGitHubSyncModal());
    }
    if (this.githubSyncModal) {
      this.githubSyncModal.addEventListener('click', (e) => {
        if (e.target === this.githubSyncModal) this.closeGitHubSyncModal();
      });
    }

    // Botón de Desbloqueo / Autenticación
    if (this.btnSyncAuth) {
      this.btnSyncAuth.addEventListener('click', async () => {
        const pwd = (this.syncPasswordInput ? this.syncPasswordInput.value : '').trim();
        if (!pwd) {
          this.showSyncFeedback('error', 'Contraseña requerida', 'Por favor ingresa tu contraseña de acceso.');
          if (this.syncPasswordInput) this.syncPasswordInput.focus();
          return;
        }

        this.btnSyncAuth.disabled = true;
        this.showSyncFeedback('info', 'Verificando credenciales...', 'Consultando servidor Vercel / local...');

        const res = await this.githubSyncService.authenticate(pwd);
        this.btnSyncAuth.disabled = false;

        if (res.success) {
          if (this.syncPasswordInput) this.syncPasswordInput.value = '';
          this.showSyncFeedback('success', '¡Acceso concedido!', 'Sesión autorizada para usar la IA y sincronizar proyectos.');
          setTimeout(() => this.hideSyncFeedback(), 2500);
        } else {
          this.showSyncFeedback('error', 'Autenticación fallida', res.error || 'Contraseña incorrecta.');
        }
      });
    }

    // Presionar Enter en el campo de contraseña
    if (this.syncPasswordInput) {
      this.syncPasswordInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (this.btnSyncAuth) this.btnSyncAuth.click();
        }
      });
    }

    // Botón de Cerrar Sesión
    if (this.btnSyncLogout) {
      this.btnSyncLogout.addEventListener('click', async () => {
        if (!await this.githubSyncService.logout()) return;
        this.showSyncFeedback('info', 'Sesión cerrada', 'El acceso al repositorio requiere contraseña nuevamente.');
        setTimeout(() => this.hideSyncFeedback(), 2000);
      });
    }

    // Botón Comprobar Nube
    if (this.btnSyncCheckRemote) {
      this.btnSyncCheckRemote.addEventListener('click', async () => {
        if (!this.githubSyncService.isAuthenticated()) {
          this.showSyncFeedback('warning', 'Sesión bloqueada', 'Ingresa tu contraseña para consultar GitHub.');
          return;
        }
        this.btnSyncCheckRemote.disabled = true;
        this.showSyncFeedback('info', 'Consultando GitHub...', 'Comprobando último commit en la rama.');
        await this.githubSyncService.checkRemoteHead();
        this.btnSyncCheckRemote.disabled = false;
        this.showSyncFeedback('success', 'Consulta completada', 'Estado remoto actualizado en la comparativa.');
        setTimeout(() => this.hideSyncFeedback(), 2000);
      });
    }

    // Botón Sincronizar e Integrar Ahora
    if (this.btnSyncExecuteNow) {
      this.btnSyncExecuteNow.addEventListener('click', async () => {
        if (!this.githubSyncService.isAuthenticated()) {
          this.showSyncFeedback('warning', 'Sesión bloqueada', 'Ingresa tu contraseña antes de sincronizar.');
          if (this.syncPasswordInput) this.syncPasswordInput.focus();
          return;
        }
        this.btnSyncExecuteNow.disabled = true;
        this.showSyncFeedback('info', 'Sincronizando...', 'Descargando, fusionando y subiendo estado integrado a GitHub...');

        const res = await this.githubSyncService.sync({ isAuto: false });
        this.btnSyncExecuteNow.disabled = false;

        if (res.success) {
          this.showSyncFeedback('success', '¡Sincronización completa!', `Datos integrados sin pérdida: ${res.summary}`);
          setTimeout(() => this.hideSyncFeedback(), 3500);
        } else {
          this.showSyncFeedback('error', 'Error al sincronizar', res.error || 'Ocurrió un fallo en la operación.');
        }
      });
    }

    // Opciones y Políticas de Sincronización
    if (this.syncOptAutoSync) {
      this.syncOptAutoSync.addEventListener('change', () => {
        this.githubSyncService.saveConfig({ autoSync: this.syncOptAutoSync.checked });
      });
    }
    if (this.syncOptFocusCheck) {
      this.syncOptFocusCheck.addEventListener('change', () => {
        this.githubSyncService.saveConfig({ checkOnFocus: this.syncOptFocusCheck.checked });
      });
    }
    if (this.syncOptAiConfig) {
      this.syncOptAiConfig.addEventListener('change', () => {
        this.githubSyncService.saveConfig({ syncAiConfig: this.syncOptAiConfig.checked });
      });
    }
    if (this.syncOptConflictStrat) {
      this.syncOptConflictStrat.addEventListener('change', () => {
        this.githubSyncService.saveConfig({ conflictStrategy: this.syncOptConflictStrat.value });
      });
    }

    // Botones de Copia de Seguridad Offline / Migración en el Modal
    if (this.btnModalExportWorkspace) {
      this.btnModalExportWorkspace.addEventListener('click', () => {
        this.exportFullWorkspace();
      });
    }
    if (this.btnModalImportWorkspace) {
      this.btnModalImportWorkspace.addEventListener('click', () => {
        this.triggerImportFullWorkspace();
      });
    }

    // Suscripción a cambios de estado del servicio
    this.githubSyncService.subscribe((state) => this.renderSyncState(state));

    // Render inicial
    this.renderSyncState({
      status: this.githubSyncService.status,
      serverConfigured: this.githubSyncService.serverConfigured,
      authenticated: this.githubSyncService.isAuthenticated(),
      repoName: this.githubSyncService.repoName,
      branch: this.githubSyncService.branch,
      config: this.githubSyncService.config,
      session: this.githubSyncService.session,
      meta: this.githubSyncService.meta,
      lastError: this.githubSyncService.lastError
    });
  }

  openGitHubSyncModal() {
    if (!this.githubSyncModal) return;

    // Sincronizar campos de formulario con la configuración activa
    const cfg = this.githubSyncService.config;
    if (this.syncOptAutoSync) this.syncOptAutoSync.checked = Boolean(cfg.autoSync);
    if (this.syncOptFocusCheck) this.syncOptFocusCheck.checked = Boolean(cfg.checkOnFocus);
    if (this.syncOptAiConfig) this.syncOptAiConfig.checked = Boolean(cfg.syncAiConfig);
    if (this.syncOptConflictStrat) this.syncOptConflictStrat.value = cfg.conflictStrategy || 'fork';

    this.githubSyncModal.classList.remove('hidden');

    // Comprobar estado remoto en vivo al abrir el modal
    if (this.githubSyncService.isAuthenticated()) {
      this.githubSyncService.checkRemoteHead();
    } else if (this.syncPasswordInput) {
      setTimeout(() => this.syncPasswordInput.focus(), 80);
    }
  }

  closeGitHubSyncModal() {
    if (!this.githubSyncModal) return;
    this.githubSyncModal.classList.add('hidden');
    this.hideSyncFeedback();
  }

  exportFullWorkspace() {
    this.closeProjectsMenu();
    this.closeGitHubSyncModal();
    const meta = {
      aiConfig: this.aiProviderService ? this.aiProviderService.config : null,
      studioPreferences: this.sceneManager ? {
        cameraMode: this.sceneManager.cameraNavMode,
        freeLookStyle: this.sceneManager.freeLookStyle,
        isDarkTheme: this.sceneManager.isDarkTheme,
        settings: this.sceneManager.settings
      } : null
    };
    this.storageManager.downloadWorkspaceBundle(meta);
  }

  triggerImportFullWorkspace() {
    this.closeProjectsMenu();
    this.closeGitHubSyncModal();
    if (this.fileImportWorkspace) {
      this.fileImportWorkspace.value = '';
      this.fileImportWorkspace.click();
    }
  }

  handleWorkspaceFileImport(file) {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) return this.showToast('El archivo supera 16 MiB.');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target.result;
        const bundle = JSON.parse(text);
        const summary = this.storageManager.importWorkspaceBundle(bundle, this.githubSyncService);
        this.renderPalette();
        this.renderProjectsList();
        const active = this.storageManager.getActiveProject();
        if (active && this.projectNameInput) {
          this.projectNameInput.value = active.name;
        }
        this.updateVoxelCount(this.store.voxels.size);
        this.showToast(`Copia de seguridad restaurada (${summary})`);
      } catch (err) {
        console.error('Error al importar copia de seguridad:', err);
        this.showToast('Error: El archivo no es una copia de seguridad válida.');
      }
    };
    reader.readAsText(file);
  }

  showSyncFeedback(type, title, msg) {
    if (!this.syncFeedbackBox) return;
    this.syncFeedbackBox.className = `ai-validation-box ${type}`;
    if (this.syncFeedbackTitle) this.syncFeedbackTitle.textContent = title;
    if (this.syncFeedbackMsg) this.syncFeedbackMsg.textContent = msg;
    this.syncFeedbackBox.classList.remove('hidden');
  }

  hideSyncFeedback() {
    if (!this.syncFeedbackBox) return;
    this.syncFeedbackBox.classList.add('hidden');
  }

  renderSyncState(state) {
    const isAuth = state.authenticated;
    const status = state.status;

    // 1. Actualizar Punto e Indicador en Barra Superior
    if (this.cloudSyncDot) {
      this.cloudSyncDot.className = `sync-status-dot status-${status}`;
    }

    if (this.cloudSyncGroup) {
      this.cloudSyncGroup.classList.toggle('is-syncing', status === 'syncing');
    }

    let labelText = 'GitHub';
    let tooltip = 'Sincronización con GitHub';

    switch (status) {
      case 'synced':
        labelText = 'Al día';
        tooltip = 'Todo respaldado en GitHub (100% sincronizado)';
        break;
      case 'local_ahead':
        labelText = 'Pendiente';
        tooltip = 'Tienes proyectos guardados pendientes de subir a GitHub';
        break;
      case 'remote_ahead':
        labelText = 'Nube nueva';
        tooltip = 'Hay versiones más recientes en GitHub listas para integrar';
        break;
      case 'diverged':
        labelText = 'Divergencia';
        tooltip = 'Cambios tanto en este navegador como en GitHub. Clic para integrar';
        break;
      case 'syncing':
        labelText = 'Sincronizando...';
        tooltip = 'Sincronizando con GitHub Contents API...';
        break;
      case 'locked':
        labelText = 'Bloqueado';
        tooltip = 'Sesión expirada o bloqueada. Clic para ingresar contraseña';
        break;
      case 'unconfigured':
        labelText = 'Sin configurar';
        tooltip = 'Faltan variables GITHUB_PAT / GITHUB_REPO en Vercel';
        break;
      case 'error':
        labelText = 'Error';
        tooltip = state.lastError || 'Fallo de conexión con GitHub';
        break;
    }

    if (this.cloudSyncLabel) {
      this.cloudSyncLabel.textContent = labelText;
    }
    if (this.btnCloudSync) {
      this.btnCloudSync.title = tooltip;
    }

    // 2. Actualizar Elementos dentro del Modal (si existen en DOM)
    if (this.syncRepoName) {
      this.syncRepoName.textContent = state.repoName ? `${state.repoName} (${state.branch || 'main'})` : 'Sin repositorio configurado';
    }

    if (this.syncAuthStatusPill) {
      if (!state.serverConfigured) {
        this.syncAuthStatusPill.className = 'auth-status-pill unconfigured';
        this.syncAuthStatusPill.textContent = 'Sin variables .env';
      } else if (isAuth) {
        this.syncAuthStatusPill.className = 'auth-status-pill authenticated';
        this.syncAuthStatusPill.textContent = 'Autorizado';
      } else {
        this.syncAuthStatusPill.className = 'auth-status-pill locked';
        this.syncAuthStatusPill.textContent = 'Bloqueado (Requiere clave)';
      }
    }

    if (this.syncUnconfiguredMsg) {
      this.syncUnconfiguredMsg.classList.toggle('hidden', state.serverConfigured);
    }

    if (this.btnSyncLogout) {
      this.btnSyncLogout.classList.toggle('hidden', !isAuth);
    }
    if (this.btnSyncAuth) {
      this.btnSyncAuth.textContent = isAuth ? 'Renovar Sesión' : 'Desbloquear Acceso';
    }

    // Comparativa Local
    const localProjects = this.storageManager?.projects || [];
    if (this.syncLocalCount) {
      this.syncLocalCount.textContent = `${localProjects.length} proyectos`;
    }
    if (this.syncLocalState) {
      const isAhead = status === 'local_ahead' || status === 'diverged';
      this.syncLocalState.className = `stat-tag ${isAhead ? 'tag-pending' : 'tag-ok'}`;
      this.syncLocalState.textContent = isAhead ? 'Cambios pendientes' : 'Al día';
    }

    // Comparativa Remota
    if (this.syncRemoteSha) {
      const sha = state.meta?.lastSyncedRemoteSha;
      this.syncRemoteSha.textContent = sha ? sha.substring(0, 7) : '--';
    }
    if (this.syncRemoteTime) {
      this.syncRemoteTime.textContent = this.formatRelativeDate(state.meta?.lastSyncTimestamp);
    }

    // Indicador Central de Flujo
    if (this.syncFlowBadge) {
      this.syncFlowBadge.className = `sync-flow-pill status-${status}`;
    }
    if (this.syncFlowText) {
      this.syncFlowText.textContent = labelText;
    }
  }
}
