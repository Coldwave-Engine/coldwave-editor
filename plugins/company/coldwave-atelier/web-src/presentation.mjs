import { FONT_FAMILY, newElementWith, CaptureUpdateAction } from "@excalidraw/excalidraw";

const propertyKeys = {
  strokeColor: "currentItemStrokeColor",
  backgroundColor: "currentItemBackgroundColor",
  strokeWidth: "currentItemStrokeWidth",
  opacity: "currentItemOpacity",
};
export function initialDrawingStyle() {
  return {
    currentItemRoughness: 0,
    currentItemFontFamily: FONT_FAMILY.Nunito,
    currentItemStrokeWidth: 1,
    currentItemRoundness: "sharp",
  };
}
export function presentationState(elements, state) {
  const selection = elements.filter((element) => !element.isDeleted && state.selectedElementIds[element.id]);
  const selected = selection[0];
  const differs = (read) => selection.some((element) => read(element) !== read(selected));
  return {
    activeTool: state.activeTool.type,
    sidebarOpen: !!state.openSidebar,
    libraryOpen: state.openSidebar?.name === "default" && state.openSidebar?.tab === "library",
    zoom: state.zoom.value,
    properties: {
      ...Object.fromEntries(
        Object.entries(propertyKeys).map(([key, current]) => [key, selected?.[key] ?? state[current]]),
      ),
      mixed: {
        ...Object.fromEntries(Object.keys(propertyKeys).map((key) => [key, differs((element) => element[key])])),
        noFill: differs((element) => element.backgroundColor === "transparent"),
      },
    },
  };
}
export function updateDrawingProperties(api, patch) {
  const state = api.getAppState();
  const changes = Object.fromEntries(Object.entries(patch).filter(([key]) => key in propertyKeys));
  api.updateScene({
    elements: api
      .getSceneElements()
      .map((element) => (state.selectedElementIds[element.id] ? newElementWith(element, changes) : element)),
    appState: Object.fromEntries(Object.entries(changes).map(([key, value]) => [propertyKeys[key], value])),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}
export function setDrawingZoom(api, value) {
  api.updateScene({
    appState: { zoom: { value: Math.max(0.1, Math.min(30, value)) } },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}
