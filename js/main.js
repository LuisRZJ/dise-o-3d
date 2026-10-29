import { VoxelStore } from './core/VoxelStore.js';
import { SceneManager } from './engine/SceneManager.js';
import { VoxelMeshBuilder } from './engine/VoxelMeshBuilder.js';
import { ToolController } from './tools/ToolController.js';
import { StorageManager } from './io/StorageManager.js';
import { UIManager } from './ui/UIManager.js';
import { PlayerController } from './controllers/PlayerController.js';

function bootstrap() {
  const canvas = document.getElementById('viewport');
  if (!canvas) {
    console.error('No se encontró el elemento <canvas id="viewport">.');
    return;
  }

  const store = new VoxelStore();
  const sceneManager = new SceneManager(canvas);
  const meshBuilder = new VoxelMeshBuilder(sceneManager, store);
  sceneManager.setRaycastTargetsProvider(() => meshBuilder.getRaycastTargets());
  const toolController = new ToolController(sceneManager, store, meshBuilder);
  const playerController = new PlayerController(sceneManager, store, toolController);

  let uiManager = null;
  const storageManager = new StorageManager(store, sceneManager, meshBuilder, (msg) => {
    if (uiManager) uiManager.showToast(msg);
  });

  uiManager = new UIManager(store, sceneManager, meshBuilder, toolController, storageManager, playerController);

  // Inicializar biblioteca de proyectos (restaura proyecto activo o inicializa la biblioteca con las plantillas base)
  const activeProject = storageManager.initProjectsLibrary();
  if (activeProject) {
    uiManager.projectNameInput.value = activeProject.name;
    uiManager.renderPalette();
    uiManager.updateVoxelCount(store.voxels.size);
  }

  // Bucle de renderizado principal
  let lastTime = performance.now();
  function animate() {
    requestAnimationFrame(animate);
    const now = performance.now();
    const dt = (now - lastTime) / 1000;
    lastTime = now;

    if (playerController && playerController.isActive) {
      playerController.update(dt);
    }

    sceneManager.render();
  }

  animate();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
