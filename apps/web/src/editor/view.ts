// Pure view: Model -> Document. All derived data (validation, HLSL)
// is computed here from the Model; the Model itself stays minimal.

import { Option } from 'effect'

import { type Graph } from '@hlsl-editor/graph'
import { evaluateNode, generate, validate } from '@hlsl-editor/shader-compiler'
import {
  NODE_REGISTRY,
  NODE_TYPES,
  isNodeType,
  isRerouteType,
} from '@hlsl-editor/shader-nodes'

import { collapsedBounds, hiddenNodeIds } from './collapse'
import {
  GRAYSCALE,
  HONEYCOMB,
  PICKER_H,
  PICKER_W,
  hexToRgb,
  normalizeHexColor,
  rgbFromChannels,
  rgbToHex,
} from './color-picker'
import { GROUP_COLORS, GROUP_HEADER, GROUP_PAD, groupBounds } from './groups'
import {
  BASE_H,
  BASE_W,
  HEADER_H,
  NODE_W,
  PAD,
  REROUTE_SIZE,
  ROW_H,
  ZOOM_MAX,
  ZOOM_MIN,
  nodeHeight,
  nodeWidth,
  portY,
} from './layout'
import { type Document, type Html, type HtmlBuilder } from './legacy-html'
import { nodesInRect, worldRect } from './marquee'
import { Message } from './message'
import {
  MINIMAP_H,
  MINIMAP_PAD,
  MINIMAP_W,
  minimapTransform,
  sceneBounds,
} from './minimap'
import {
  type CollapsedNode,
  type EditorEdge,
  type EditorNode,
  type Group,
  type Model,
  toDomainGraph,
} from './model'
import {
  LOADING_VARIANTS,
  type LoadingVariant,
  type NodeStatus,
  deriveNodeStatuses,
} from './node-status'
import { declarationOfUsage, isNamedRerouteLink, rerouteName } from './reroutes'
import {
  SHORTCUT_CATEGORIES,
  SHORTCUT_COMMANDS,
  SHORTCUT_PLATFORMS,
  type ShortcutCommand,
  bindingFor,
  bindingsEqual,
  formatShortcut,
} from './shortcuts'

function portPosition(
  node: EditorNode,
  portName: string,
  direction: 'in' | 'out',
): { x: number; y: number } | null {
  if (!isNodeType(node.type)) {
    return null
  }
  const def = NODE_REGISTRY[node.type]
  const list = direction === 'in' ? def.inputs : def.outputs
  const index = list.findIndex(p => p.name === portName)
  if (index < 0) {
    return null
  }
  return {
    x: node.position.x + (direction === 'in' ? 0 : nodeWidth(node.type)),
    y: node.position.y + portY(node.type, index),
  }
}

// Converts a client-space pointer position into world coordinates using the
// SVG's own screen transform, which accounts for the viewBox, zoom, pan, and
// the default `xMidYMid meet` fit. Falls back to the zoom approximation when
// the transform is unavailable (for example a detached test element), so the
// math stays usable without a live canvas.
function pointerToWorld(
  model: Model,
  target: EventTarget | null,
  clientX: number,
  clientY: number,
): { x: number; y: number; worldPerPixel: number } {
  const svg = target instanceof SVGElement ? target.ownerSVGElement : null
  if (svg !== null && typeof svg.getScreenCTM === 'function') {
    const ctm = svg.getScreenCTM()
    if (ctm !== null) {
      const inverse = ctm.inverse()
      const x = inverse.a * clientX + inverse.c * clientY + inverse.e
      const y = inverse.b * clientX + inverse.d * clientY + inverse.f
      const worldPerPixel = Math.hypot(inverse.a, inverse.b)
      if (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(worldPerPixel) &&
        worldPerPixel > 0
      ) {
        return { x, y, worldPerPixel }
      }
    }
  }
  const zoom = model.viewport.zoom
  return {
    x: model.viewport.x + clientX / zoom,
    y: model.viewport.y + clientY / zoom,
    worldPerPixel: 1 / zoom,
  }
}

const TYPE_COLORS: Record<string, string> = {
  float: '#cfcfcf',
  float2: '#68c674',
  float3: '#d9bd55',
  float4: '#d97a9e',
}

const CATEGORY_COLORS: Record<string, string> = {
  Input: '#cfcfcf',
  Math: '#65bf72',
  Vector: '#d9bd55',
  Utility: '#9a9a9a',
  Texture: '#d68d4b',
  Output: '#d99a4e',
  Scene: '#d9bd55',
}

function categoryColor(category: string): string {
  return CATEGORY_COLORS[category] ?? '#8b949e'
}

// Named reroute declarations/usages are created through the reroute actions,
// never dropped in standalone (a lone usage has no declaration to link to).
const PALETTE_TYPES = NODE_TYPES.filter(
  type => type !== 'NamedRerouteDeclaration' && type !== 'NamedRerouteUsage',
)

function typeColor(type: string): string {
  return TYPE_COLORS[type] ?? '#8b949e'
}

const STATUS_COLORS: Record<NodeStatus, string> = {
  initial: '#30363d',
  loading: '#58a6ff',
  success: '#3fb950',
  warning: '#d29922',
  error: '#f85149',
}

// A node wrapper that shows one of five states. The node body border takes
// the status colour; the loading state adds chrome on top, either a
// travelling dashed border (`border`) or a dimming overlay with a spinner
// (`overlay`).
function nodeStatusIndicator(
  h: HtmlBuilder<Message>,
  status: NodeStatus,
  variant: LoadingVariant,
  width: number,
  height: number,
): Html {
  if (status !== 'loading') {
    return h.empty
  }
  const color = STATUS_COLORS.loading
  if (variant === 'overlay') {
    const r = 16
    return h.g(
      [h.Class('node-status-indicator')],
      [
        h.rect([
          h.X('0'),
          h.Y('0'),
          h.Width(String(width)),
          h.Height(String(height)),
          h.Rx('8'),
          h.Fill('#0a0c10'),
          h.FillOpacity('0.7'),
        ]),
        h.circle([
          h.Cx(String(width / 2)),
          h.Cy(String(height / 2)),
          h.R(String(r)),
          h.Fill('none'),
          h.Stroke(color),
          h.StrokeWidth('3'),
          h.StrokeLinecap('round'),
          h.StrokeDasharray(`${r} ${r * 3}`),
          h.Class('node-status-spinner'),
        ]),
      ],
    )
  }
  return h.rect([
    h.X('0'),
    h.Y('0'),
    h.Width(String(width)),
    h.Height(String(height)),
    h.Rx('8'),
    h.Fill('none'),
    h.Stroke(color),
    h.StrokeWidth('2.5'),
    h.StrokeDasharray('18 14'),
    h.Class('node-status-border'),
  ])
}

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2)
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}

const HIGHLIGHT_COLOR = '#55a6f4'

const NEUTRAL_WIRE = '#4b4b4b'

// Wires take the colour of the type that flows through them. Reroutes are
// transparent to the compiler, so the colour resolves through them to the
// upstream port that actually carries the value.
function resolvedSourceType(
  model: Model,
  edge: EditorEdge,
  depth?: number,
): string | null {
  const level = depth ?? 0
  if (level > 12) {
    return null
  }
  const source = model.nodes.find(n => n.id === edge.sourceNodeId)
  if (source === undefined) {
    return null
  }
  if (!isRerouteType(source.type)) {
    if (!isNodeType(source.type)) {
      return null
    }
    const port = NODE_REGISTRY[source.type].outputs.find(
      o => o.name === edge.sourcePort,
    )
    return port === undefined ? null : port.valueType
  }
  const upstream = model.edges.find(
    e => e.targetNodeId === source.id && e.targetPort === 'in',
  )
  return upstream === undefined
    ? null
    : resolvedSourceType(model, upstream, level + 1)
}

function wireColor(model: Model, edge: EditorEdge): string {
  const valueType = resolvedSourceType(model, edge)
  return valueType === null
    ? NEUTRAL_WIRE
    : (TYPE_COLORS[valueType] ?? NEUTRAL_WIRE)
}

// An edge lights up when hovered or selected. The nodes it connects light
// up with it, so the user can read where a wire goes at a glance.
function activeEdgeIds(model: Model): ReadonlySet<string> {
  const ids = new Set<string>()
  const hovered = Option.getOrNull(model.hoveredEdgeId)
  if (hovered !== null) {
    ids.add(hovered)
  }
  const selected = Option.getOrNull(model.selectedEdgeId)
  if (selected !== null) {
    ids.add(selected)
  }
  return ids
}

function highlightedNodeIds(model: Model): ReadonlySet<string> {
  const active = activeEdgeIds(model)
  return model.edges.reduce<Set<string>>((acc, edge) => {
    if (!active.has(edge.id)) {
      return acc
    }
    const next = new Set(acc)
    next.add(edge.sourceNodeId)
    next.add(edge.targetNodeId)
    return next
  }, new Set())
}

// VIEW

export const view = (model: Model, h: HtmlBuilder<Message>): Document => {
  const graph = toDomainGraph(model)
  const result = generate(graph, model.shaderTarget)
  const errors = result.ok ? [] : result.errors
  const errorNodes = new Set(
    errors.flatMap(e => (e.nodeId !== undefined ? [e.nodeId] : [])),
  )
  const errorPorts = new Set(
    errors.flatMap(e => (e.portId !== undefined ? [e.portId] : [])),
  )
  const nodeStatuses = deriveNodeStatuses(model, errorNodes)

  return {
    title: `HLSL = GLSL — ${model.nodes.length} nodes`,
    body: h.div(
      [h.Class('ue-app')],
      [
        h.div(
          [h.Class('ue-window')],
          [
            titlebarView(h),
            toolbarView(model, h),
            h.div(
              [h.Class(`ue-main mode-${model.editorMode}`)],
              [
                h.div(
                  [h.Class('ue-left')],
                  [viewportPanel(model, h), detailsPanel(model, h)],
                ),
                model.editorMode === 'code'
                  ? h.empty
                  : graphPanel(model, h, graph, errorPorts, nodeStatuses),
                model.editorMode === 'nodes'
                  ? h.empty
                  : workspaceCodeView(model, h),
                bottomPanel(model, h, result, errors),
                model.editorMode === 'code' ? h.empty : paletteView(model, h),
                h.div(
                  [h.Class('mobile-fallback')],
                  [
                    h.div(
                      [h.Class('mobile-preview')],
                      [
                        h.div([
                          h.Class('material-sphere'),
                          h.AriaLabel('Material preview sphere'),
                        ]),
                        h.div(
                          [h.Class('mobile-copy')],
                          [
                            h.b([], ['M_ShaderGraph']),
                            'Unreal-style material graph for the HLSL = GLSL editor.',
                            h.span(
                              [],
                              [
                                `${model.nodes.length} nodes · ${model.edges.length} edges · fragment shader`,
                              ],
                            ),
                          ],
                        ),
                      ],
                    ),
                    h.div(
                      [h.Class('mobile-nodes')],
                      model.nodes
                        .slice(0, 8)
                        .map(node =>
                          h.span(
                            [],
                            [
                              isNodeType(node.type)
                                ? NODE_REGISTRY[node.type].label
                                : node.type,
                            ],
                          ),
                        ),
                    ),
                    h.div(
                      [h.Class('mobile-note')],
                      [
                        'The full graph, Details, and Palette panels are laid out for desktop. Open this page on a wider screen to edit.',
                      ],
                    ),
                  ],
                ),
              ],
            ),
            statusBarView(model, h),
          ],
        ),
        settingsView(model, h),
        colorPickerView(model, h),
      ],
    ),
  }
}

const UE_MENU_ITEMS = [
  'File',
  'Edit',
  'Asset',
  'Window',
  'Tools',
  'Help',
] as const

const UE_PALETTE_CATEGORIES = [
  'Input',
  'Math',
  'Vector',
  'Texture',
  'Scene',
  'Utility',
  'Output',
] as const

const SCENE_NODE_TYPES = new Set([
  'NormalVector',
  'WorldPosition',
  'MainLightDirection',
  'Camera',
])

function ueIcon(
  h: HtmlBuilder<Message>,
  paths: ReadonlyArray<string>,
  className = 'ue-icon',
): Html {
  return h.svg(
    [h.ViewBox('0 0 24 24'), h.Class(className)],
    paths.map(path => h.path([h.D(path)])),
  )
}

function uePanelHead(
  h: HtmlBuilder<Message>,
  title: string,
  icon?: ReadonlyArray<string>,
  meta?: string,
): Html {
  return h.div(
    [h.Class('ue-panel-head')],
    [
      icon === undefined ? h.empty : ueIcon(h, icon, 'head-icon'),
      h.span([], [title]),
      meta === undefined ? h.empty : h.span([h.Class('head-meta')], [meta]),
      h.div([h.Class('head-tools')], [h.span([], ['×'])]),
    ],
  )
}

function ueTool(
  h: HtmlBuilder<Message>,
  label: string,
  paths: ReadonlyArray<string>,
  message?: Message,
  extraClass = 'ue-tool',
): Html {
  return h.button(
    [
      ...(message === undefined ? [] : [h.OnClick(message)]),
      h.Class(extraClass),
    ],
    [ueIcon(h, paths), h.span([], [label])],
  )
}

function titlebarView(h: HtmlBuilder<Message>): Html {
  return h.div(
    [h.Class('ue-titlebar')],
    [
      h.div([h.Class('ue-app-mark')], [h.span([], ['GL'])]),
      h.nav(
        [h.Class('ue-menu'), h.AriaLabel('Editor menus')],
        UE_MENU_ITEMS.map(item => h.button([], [item])),
      ),
      h.div(
        [h.Class('ue-doc-wrap')],
        [
          h.div(
            [h.Class('ue-doc')],
            [
              h.span([h.Class('doc-icon')]),
              h.span([h.Class('doc-name')], ['M_ShaderGraph']),
              h.button(
                [h.Class('doc-close'), h.AriaLabel('Close document')],
                ['×'],
              ),
            ],
          ),
          h.button(
            [
              h.OnClick(Message.RequestedLearn()),
              h.Class('title-learn'),
              h.AriaLabel('Learn HLSL and GLSL'),
              h.Title('Open the learning hub'),
            ],
            [
              ueIcon(h, [
                'M4 4h6v16H4z',
                'M14 4h6v16h-6z',
                'M10 7h4M10 11h4M10 15h4',
              ]),
              h.span([], ['Learn']),
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('ue-win-buttons')],
        [
          h.span([], ['−']),
          h.span([], ['□']),
          h.span([h.Class('close')], ['×']),
        ],
      ),
    ],
  )
}

function workspaceModeControl(model: Model, h: HtmlBuilder<Message>): Html {
  const modes: ReadonlyArray<readonly [Model['editorMode'], string]> = [
    ['nodes', 'Nodes'],
    ['split', 'Split'],
    ['code', 'Code'],
  ]
  return h.div(
    [h.Class('workspace-mode'), h.AriaLabel('Workspace mode')],
    [
      h.span([h.Class('workspace-mode-label')], ['Mode']),
      h.div(
        [h.Class('ue-seg')],
        modes.map(([mode, label]) =>
          h.button(
            [
              h.OnClick(Message.ChangedEditorMode({ mode })),
              h.Class(model.editorMode === mode ? 'active' : ''),
              h.AriaPressed(model.editorMode === mode ? 'true' : 'false'),
              h.AriaLabel(`${label} workspace`),
              h.Title(`${label} workspace`),
            ],
            [label],
          ),
        ),
      ),
    ],
  )
}

function toolbarView(model: Model, h: HtmlBuilder<Message>): Html {
  return h.div(
    [h.Class('ue-toolbar')],
    [
      ueTool(
        h,
        'Save',
        ['M4 3h12l4 4v14H4z', 'M8 3v6h8V3', 'M8 21v-7h8v7'],
        Message.RequestedSave(),
      ),
      ueTool(h, 'Browse', ['M3 6h7l2 2h9v11H3z'], Message.RequestedImport()),
      ueTool(
        h,
        'Apply',
        ['M12 3a9 9 0 1 0 9 9', 'm8 12 2.5 2.5L16 9'],
        Message.RequestedPlay(),
      ),
      ueTool(
        h,
        'Search',
        ['M15.5 15.5 21 21', 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z'],
        Message.ClearedSearch(),
      ),
      h.span([h.Class('ue-tool sep')]),
      ueTool(
        h,
        'Home',
        ['m4 11 8-7 8 7', 'M6 10v10h12V10'],
        Message.ResetView(),
        'ue-tool optional',
      ),
      ueTool(
        h,
        'Hierarchy',
        [
          'M9 3h6v5H9z',
          'M3 16h6v5H3z',
          'M15 16h6v5h-6z',
          'M12 8v4M6 16v-2h12v2',
        ],
        Message.ToggledMinimap(),
        'ue-tool optional',
      ),
      ueTool(
        h,
        'Live Update',
        ['M20 7v5h-5', 'M19 12a7 7 0 1 0-2 5'],
        Message.ToggledSimulateLoading(),
        'ue-tool optional',
      ),
      ueTool(
        h,
        'Clean Graph',
        ['m4 20 5-5', 'm9 15 7-9 3 3-9 7z', 'm5 16 3 3'],
        undefined,
        'ue-tool optional disabled',
      ),
      ueTool(
        h,
        'Preview State',
        [
          'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12Z',
          'M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
        ],
        Message.RequestedPlay(),
        'ue-tool optional',
      ),
      ueTool(
        h,
        'Stats',
        [
          'M4 20V4',
          'M4 20h16',
          'M7 17v-5h3v5z',
          'M12 17V9h3v8z',
          'M17 17V6h3v11z',
        ],
        Message.ChangedBottomTab({ tab: 'stats' }),
        'ue-tool optional',
      ),
      ueTool(
        h,
        'Platform Stats',
        ['M3 4h18v12H3z', 'M8 20h8M12 16v4'],
        Message.ChangedBottomTab({ tab: 'logs' }),
        'ue-tool optional',
      ),
      h.span([h.Class('push')]),
      workspaceModeControl(model, h),
      h.div(
        [h.Class('ue-target')],
        [
          h.span([h.Class('ue-target-label')], ['Target']),
          h.div(
            [h.Class('ue-seg'), h.AriaLabel('Shader target')],
            (['hlsl', 'glsl'] as const).map(target =>
              h.button(
                [
                  h.OnClick(Message.ChangedShaderTarget({ target })),
                  h.AriaPressed(
                    model.shaderTarget === target ? 'true' : 'false',
                  ),
                  h.AriaLabel(`${target === 'hlsl' ? 'HLSL' : 'GLSL'} target`),
                ],
                [target === 'hlsl' ? 'HLSL' : 'GLSL'],
              ),
            ),
          ),
          h.span(
            [h.Class('ue-target-state')],
            [
              model.shaderTarget === 'hlsl'
                ? 'Fragment · SM 6.0'
                : 'Fragment · GLSL ES 3.0',
            ],
          ),
        ],
      ),
      ueTool(
        h,
        'Play',
        ['M8 5v14l11-7z'],
        Message.RequestedPlay(),
        'ue-tool primary',
      ),
      h.button(
        [
          h.OnClick(Message.OpenedSettings()),
          h.Class('ue-tool'),
          h.AriaLabel('Settings'),
          h.Title('Editor settings'),
        ],
        [
          ueIcon(h, [
            'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
            'M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
          ]),
        ],
      ),
    ],
  )
}

function viewportPanel(model: Model, h: HtmlBuilder<Message>): Html {
  const meshButton = (mesh: Model['previewMesh'], label: string): Html =>
    h.button(
      [
        h.Class(mesh === model.previewMesh ? 'vp-mesh active' : 'vp-mesh'),
        h.OnClick(Message.ChangedPreviewMesh({ mesh })),
        h.AriaLabel(`Preview on ${label.toLowerCase()}`),
        h.AriaPressed(mesh === model.previewMesh ? 'true' : 'false'),
        h.Title(`Switch preview to ${label.toLowerCase()}`),
      ],
      [label],
    )
  return h.section(
    [h.Class('ue-panel viewport-panel')],
    [
      uePanelHead(h, 'Viewport', [
        'M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12Z',
        'M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
      ]),
      h.div(
        [h.Class('ue-panel-body')],
        [
          h.div(
            [h.Class('viewport-toolbar')],
            [
              h.button(
                [h.Class('vp-btn')],
                ['Perspective ', h.span([h.Class('chev')], ['▾'])],
              ),
              h.button(
                [h.Class('vp-btn')],
                ['Lit ', h.span([h.Class('chev')], ['▾'])],
              ),
              h.button(
                [h.Class('vp-btn')],
                ['Show ', h.span([h.Class('chev')], ['▾'])],
              ),
              h.span([h.Class('vp-spacer')]),
              h.button(
                [h.Class('vp-btn'), h.AriaLabel('Viewport options')],
                ['⋯'],
              ),
            ],
          ),
          h.div(
            [h.Class('viewport-meta')],
            [
              h.span([h.Class('viewport-label')], ['Preview']),
              h.div(
                [h.Class('vp-mesh-toggle')],
                [
                  meshButton('sphere', 'Sphere'),
                  meshButton('plane', 'Plane'),
                  meshButton('box', 'Box'),
                ],
              ),
              h.span([h.Class('viewport-live')], ['GLSL']),
            ],
          ),
          h.div(
            [h.Class('viewport-stage')],
            [
              h.canvas([
                h.Id('preview-canvas'),
                h.Class('preview-canvas'),
                h.AriaLabel('Live material preview'),
              ]),
              h.div([h.Id('preview-error'), h.Class('viewport-error')]),
            ],
          ),
          h.div([h.Class('viewport-floor')]),
          h.svg(
            [h.ViewBox('0 0 53 48'), h.Class('axis-gizmo')],
            [
              h.path([
                h.D('M26 27V7'),
                h.Stroke('#d95a5a'),
                h.StrokeWidth('1.4'),
              ]),
              h.path([
                h.D('M26 27 47 38'),
                h.Stroke('#62c46b'),
                h.StrokeWidth('1.4'),
              ]),
              h.path([
                h.D('M26 27 6 38'),
                h.Stroke('#5b9ee8'),
                h.StrokeWidth('1.4'),
              ]),
              h.circle([h.Cx('26'), h.Cy('27'), h.R('2'), h.Fill('#ddd')]),
              h.text(
                [h.X('27'), h.Y('6'), h.Fill('#e07a7a'), h.FontSize('7')],
                ['X'],
              ),
              h.text(
                [h.X('47'), h.Y('42'), h.Fill('#7bd084'), h.FontSize('7')],
                ['Y'],
              ),
              h.text(
                [h.X('1'), h.Y('42'), h.Fill('#79b2ef'), h.FontSize('7')],
                ['Z'],
              ),
            ],
          ),
          h.div(
            [h.Class('viewport-icons')],
            [
              h.span([], ['◉']),
              h.span([], ['▦']),
              h.span([], ['◎']),
              h.span([], ['▣']),
            ],
          ),
        ],
      ),
    ],
  )
}

function materialSection(model: Model, h: HtmlBuilder<Message>): Html {
  const target =
    model.shaderTarget === 'hlsl' ? 'HLSL · SM 6.0' : 'GLSL · ES 3.0'
  const row = (label: string, value: string): Html =>
    h.div(
      [h.Class('detail-row')],
      [h.label([], [label]), h.div([h.Class('value')], [value])],
    )
  return h.div(
    [h.Class('detail-section')],
    [
      h.div(
        [h.Class('detail-section-head')],
        [
          h.span([h.Class('chev')], ['▾']),
          'Material',
          h.span([h.Class('badge')], ['M_ShaderGraph']),
        ],
      ),
      h.div(
        [h.Class('detail-rows')],
        [
          row('Domain', 'Surface'),
          row('Blend Mode', 'Opaque'),
          row('Shading', 'Default Lit'),
          row('Target', target),
          row('Output', 'float4 · SV_Target'),
        ],
      ),
    ],
  )
}

function selectedInspectorView(model: Model, h: HtmlBuilder<Message>): Html {
  const selectedGroup = model.groups.find(
    group => group.id === Option.getOrNull(model.selectedGroupId),
  )
  if (selectedGroup !== undefined) {
    return groupInspector(h, selectedGroup)
  }
  const selectedCollapsed = model.collapsed.find(
    entry => entry.id === Option.getOrNull(model.selectedCollapsedId),
  )
  if (selectedCollapsed !== undefined) {
    return collapsedInspector(h, selectedCollapsed)
  }
  const selected = model.nodes.find(n => n.id === model.selectedNodeIds[0])
  if (selected === undefined) {
    return h.div(
      [h.Class('detail-empty')],
      ['Select a node in the graph to edit its values.'],
    )
  }
  return isRerouteType(selected.type)
    ? rerouteInspector(h, model, selected)
    : inspectorFor(h, selected)
}

function selectedNodeBadge(model: Model, h: HtmlBuilder<Message>): Html {
  const selected =
    model.nodes.find(n => n.id === model.selectedNodeIds[0]) ??
    model.groups.find(g => g.id === Option.getOrNull(model.selectedGroupId))
  if (selected === undefined) {
    return h.empty
  }
  return h.span(
    [h.Class('badge')],
    ['type' in selected ? selected.type : 'Group'],
  )
}

function detailsPanel(model: Model, h: HtmlBuilder<Message>): Html {
  return h.section(
    [h.Class('ue-panel details-panel ue-details-app')],
    [
      uePanelHead(h, 'Details'),
      h.div(
        [h.Class('ue-panel-body ue-scroll')],
        [
          materialSection(model, h),
          h.div(
            [h.Class('detail-section')],
            [
              h.div(
                [h.Class('ue-selected-head')],
                ['Selected node', selectedNodeBadge(model, h)],
              ),
              h.div(
                [h.Class('ue-selected-body')],
                [selectedInspectorView(model, h)],
              ),
            ],
          ),
        ],
      ),
    ],
  )
}

function graphPanel(
  model: Model,
  h: HtmlBuilder<Message>,
  graph: Graph,
  errorPorts: Set<string>,
  nodeStatuses: ReadonlyMap<string, NodeStatus>,
): Html {
  return h.section(
    [h.Class('ue-panel graph-panel')],
    [
      h.div(
        [h.Class('graph-head')],
        [
          h.span([h.Class('back')], ['←']),
          h.span([], ['M_ShaderGraph']),
          h.span([h.Class('crumb-sep')], ['›']),
          h.span([h.Class('crumb-current')], ['Material Graph']),
          h.div(
            [h.Class('head-tools')],
            [
              h.span(
                [h.Class('pill')],
                [model.shaderTarget === 'hlsl' ? 'HLSL' : 'GLSL'],
              ),
              h.span(
                [h.Class('pill')],
                [`${model.nodes.length} / ${model.edges.length}`],
              ),
              h.button(
                [
                  h.OnClick(Message.ToggledMinimap()),
                  h.Class('head-button'),
                  h.AriaLabel(
                    model.minimapVisible ? 'Hide minimap' : 'Show minimap',
                  ),
                ],
                ['Minimap'],
              ),
              h.span([], ['⋯']),
            ],
          ),
        ],
      ),
      canvasView(model, h, graph, errorPorts, nodeStatuses),
    ],
  )
}

function codeTargetNode(model: Model): EditorNode | null {
  const selected = model.nodes.find(
    node => model.selectedNodeIds.includes(node.id) && node.type === 'Custom',
  )
  if (selected !== undefined) {
    return selected
  }
  const customs = model.nodes.filter(node => node.type === 'Custom')
  return customs.length === 1 ? (customs[0] ?? null) : null
}

function codeEmptyView(
  h: HtmlBuilder<Message>,
  customs: ReadonlyArray<EditorNode>,
): Html {
  if (customs.length === 0) {
    return h.div(
      [h.Class('code-empty')],
      [
        h.div([h.Class('code-empty-title')], ['No Custom node yet.']),
        h.div(
          [h.Class('code-empty-text')],
          [
            'Add a Custom node to edit its HLSL/GLSL function body here. The node graph and code stay in sync.',
          ],
        ),
        h.button(
          [
            h.OnClick(
              Message.RequestedPaletteAdd({
                nodeType: 'Custom',
                x: 220,
                y: 280,
              }),
            ),
            h.Class('code-action'),
          ],
          ['Add Custom node'],
        ),
      ],
    )
  }
  return h.div(
    [h.Class('code-empty')],
    [
      h.div([h.Class('code-empty-title')], ['Choose a Custom node']),
      h.div(
        [h.Class('code-empty-text')],
        ['Select which Custom node code should appear in this editor.'],
      ),
      h.div(
        [h.Class('code-node-list')],
        customs.map(node =>
          h.button(
            [
              h.OnClick(Message.SelectedNode({ nodeId: node.id })),
              h.Class('code-node-choice'),
            ],
            [`${node.id} · Custom HLSL`],
          ),
        ),
      ),
    ],
  )
}

function workspaceCodeView(model: Model, h: HtmlBuilder<Message>): Html {
  const customs = model.nodes.filter(node => node.type === 'Custom')
  const node = codeTargetNode(model)
  const key = model.shaderTarget
  const label = key.toUpperCase()
  const code = node === null ? '' : node.params[key]
  return h.section(
    [h.Class('ue-panel code-panel')],
    [
      h.div(
        [h.Class('code-workspace-head')],
        [
          h.span([h.Class('code-workspace-title')], ['Custom Code']),
          node === null
            ? h.span([h.Class('pill')], ['No node'])
            : h.span([h.Class('pill')], [`${node.id} · ${label}`]),
          h.span(
            [h.Class('code-workspace-hint')],
            [`${label} function body · in0..in3 are float4 · return float`],
          ),
        ],
      ),
      h.div(
        [h.Class('code-workspace-body')],
        [
          node === null
            ? codeEmptyView(h, customs)
            : h.textarea([
                h.OnInput(value =>
                  Message.UpdatedParam({
                    nodeId: node.id,
                    key,
                    valueText: value,
                  }),
                ),
                h.Value(typeof code === 'string' ? code : ''),
                h.Class('workspace-code-editor'),
                h.AriaLabel(`${node.id} ${key} code editor`),
                h.Spellcheck(false),
              ]),
          h.div(
            [h.Class('code-workspace-foot')],
            [
              'The viewport always compiles GLSL. Switch Target to GLSL to edit the preview shader.',
            ],
          ),
        ],
      ),
    ],
  )
}

function paletteCategoryFor(type: string): string {
  return SCENE_NODE_TYPES.has(type)
    ? 'Scene'
    : isNodeType(type)
      ? NODE_REGISTRY[type].category
      : 'Utility'
}

function paletteBadge(type: string): string {
  if (type === 'Add') return '+'
  if (type === 'Subtract') return '−'
  if (type === 'Multiply') return '×'
  if (type === 'Divide') return '÷'
  if (type === 'DotProduct') return 'dot'
  if (type === 'Frac') return 'frac'
  if (type === 'Length') return 'len'
  if (type === 'Step') return 'step'
  if (type === 'Split') return 'xyz'
  if (type === 'Combine') return 'vec'
  if (type === 'Reroute') return 'wire'
  if (type === 'Preview') return 'eye'
  if (type === 'FragmentOutput') return 'frag'
  if (type === 'SampleTexture2D' || type === 'SampleCubemap') return 'tex'
  if (type === 'Camera') return 'cam'
  if (type === 'UV') return 'uv'
  if (type === 'Time') return 't'
  if (type === 'WorldPosition') return 'pos'
  if (!isNodeType(type)) return ''
  const out = NODE_REGISTRY[type].outputs[0]?.valueType ?? 'float'
  return out.replace('float', '') || '1'
}

function paletteView(model: Model, h: HtmlBuilder<Message>): Html {
  const query = model.searchText.trim().toLowerCase()
  const category = model.paletteCategory
  const filtered = PALETTE_TYPES.filter(type => {
    const cat = paletteCategoryFor(type)
    if (category !== 'all' && cat !== category) {
      return false
    }
    if (query === '') {
      return true
    }
    const def = NODE_REGISTRY[type]
    return (
      def.label.toLowerCase().includes(query) ||
      type.toLowerCase().includes(query)
    )
  })
  const addPosition = () => ({
    x: Math.round(
      model.viewport.x +
        BASE_W / model.viewport.zoom / 2 -
        NODE_W / 2 +
        ((model.nextNode * 37) % 160),
    ),
    y: Math.round(
      model.viewport.y +
        BASE_H / model.viewport.zoom / 2 -
        60 +
        ((model.nextNode * 53) % 160),
    ),
  })
  return h.aside(
    [h.Class('ue-panel palette-panel')],
    [
      uePanelHead(h, 'Palette', [
        'M15.5 15.5 21 21',
        'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z',
      ]),
      h.div(
        [h.Class('palette-search')],
        [
          h.input([
            h.Type('search'),
            h.Value(model.searchText),
            h.Placeholder('Search material expressions'),
            h.OnInput(text => Message.ChangedSearch({ text })),
            h.AriaLabel('Search palette'),
          ]),
        ],
      ),
      h.div(
        [h.Class('palette-filter')],
        [
          h.span([], ['Category']),
          h.select(
            [
              h.Value(model.paletteCategory),
              h.OnChange(value =>
                Message.ChangedPaletteCategory({ category: value }),
              ),
              h.AriaLabel('Palette category'),
            ],
            [
              h.option([h.Value('all')], ['All']),
              ...UE_PALETTE_CATEGORIES.map(cat =>
                h.option([h.Value(cat)], [cat]),
              ),
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('palette-tree ue-scroll')],
        filtered.length === 0
          ? [h.div([h.Class('palette-empty')], ['No matching expressions.'])]
          : UE_PALETTE_CATEGORIES.flatMap(cat => {
              const types = filtered.filter(
                type => paletteCategoryFor(type) === cat,
              )
              if (types.length === 0) {
                return []
              }
              return [
                h.div(
                  [h.Class('palette-cat')],
                  [
                    h.span([h.Class('chev')], ['▾']),
                    cat,
                    h.span([h.Class('count')], [String(types.length)]),
                  ],
                ),
                h.div(
                  [h.Class('palette-items')],
                  types.map(type =>
                    h.button(
                      [
                        h.OnClick(
                          Message.RequestedPaletteAdd({
                            nodeType: type,
                            ...addPosition(),
                          }),
                        ),
                        h.Class(
                          `palette-item${model.newNodeType === type ? ' active' : ''}`,
                        ),
                        h.AriaLabel(`Add ${NODE_REGISTRY[type].label}`),
                      ],
                      [
                        h.span([
                          h.Class(
                            `ico ${cat === 'Math' ? 'math' : cat === 'Vector' ? 'vec' : cat === 'Texture' ? 'tex' : cat === 'Scene' ? 'scene' : cat === 'Output' ? 'out' : ''}`,
                          ),
                        ]),
                        NODE_REGISTRY[type].label,
                        h.span([h.Class('type-badge')], [paletteBadge(type)]),
                      ],
                    ),
                  ),
                ),
              ]
            }),
      ),
      h.div(
        [h.Class('palette-footer')],
        ['Click an expression to add it to the graph.'],
      ),
    ],
  )
}

function bottomStatsView(
  model: Model,
  h: HtmlBuilder<Message>,
  result: ReturnType<typeof generate>,
): Html {
  const constants = model.nodes.filter(node =>
    ['Float', 'Float2', 'Float3', 'Float4'].includes(node.type),
  ).length
  const errors = result.ok ? 0 : result.errors.length
  const generated = result.ok ? `${result.code.length} B` : '—'
  return h.div(
    [h.Class('stats-cols')],
    [
      h.ul(
        [h.Class('stats-list')],
        [
          h.li([], [h.b([], [`${model.nodes.length}`]), 'nodes']),
          h.li([], [h.b([], [`${model.edges.length}`]), 'edges']),
          h.li([], [h.b([], [`${constants}`]), 'constants']),
          h.li(
            [],
            [
              h.span(
                [h.Class(errors === 0 ? 'ok' : 'warn')],
                [errors === 0 ? '✓' : '!'],
              ),
              h.b([], [`${errors}`]),
              'errors',
            ],
          ),
          h.li([], [h.b([], [model.shaderTarget.toUpperCase()]), 'target']),
          h.li([], [h.b([], [String(model.logs.length)]), 'log entries']),
        ],
      ),
      h.div(
        [h.Class('stat-kv')],
        [
          h.span([], ['Material domain']),
          h.b([], ['Surface']),
          h.span([], ['Entry point']),
          h.b(
            [],
            [
              model.shaderTarget === 'hlsl'
                ? 'main() : SV_Target'
                : 'void main()',
            ],
          ),
          h.span([], ['Output variable']),
          h.b([], [model.shaderTarget === 'hlsl' ? 'return _n' : 'fragColor']),
          h.span([], ['Generated size']),
          h.b([], [generated]),
          h.span([], ['Graph status']),
          h.b([], [model.status === '' ? 'Ready' : model.status]),
        ],
      ),
    ],
  )
}

function bottomCodeView(
  model: Model,
  h: HtmlBuilder<Message>,
  result: ReturnType<typeof generate>,
): Html {
  const label = model.shaderTarget === 'hlsl' ? 'HLSL' : 'GLSL'
  const filename =
    model.shaderTarget === 'hlsl' ? 'fragment.hlsl' : 'fragment.glsl'
  if (!result.ok) {
    return h.div(
      [h.Class('problems-empty')],
      [
        h.span([h.Class('warn')], ['!']),
        'Graph is invalid. Fix the problems below.',
      ],
    )
  }
  return h.div(
    [h.Class('bottom-code')],
    [
      h.div(
        [h.Class('code-head')],
        [
          h.span([h.Class('lang')], [label]),
          h.span([], [filename]),
          h.button(
            [
              h.OnClick(Message.RequestedCopyShader()),
              h.AriaLabel(`Copy ${label}`),
              h.Title(`Copy generated ${label}`),
            ],
            ['Copy'],
          ),
        ],
      ),
      h.pre([], [result.code]),
    ],
  )
}

function bottomProblemsView(
  h: HtmlBuilder<Message>,
  errors: ReturnType<typeof validate>,
): Html {
  if (errors.length === 0) {
    return h.div(
      [h.Class('problems-empty')],
      [h.span([h.Class('ok')], ['✓']), 'No problems.'],
    )
  }
  return h.div(
    [h.Class('flex flex-col gap-1')],
    errors.map(error =>
      h.div(
        [h.Class('problem-row')],
        [
          h.span([h.Class('code')], [error.code]),
          h.span([], [error.message]),
          error.nodeId === undefined
            ? h.empty
            : h.button(
                [
                  h.OnClick(Message.SelectedNode({ nodeId: error.nodeId })),
                  h.Class('goto'),
                ],
                [error.nodeId],
              ),
        ],
      ),
    ),
  )
}

function bottomLogsView(model: Model, h: HtmlBuilder<Message>): Html {
  return h.div(
    [h.Class('flex flex-col gap-0.5')],
    [
      h.div(
        [h.Class('code-head')],
        [
          h.span([h.Class('lang')], ['LOG']),
          h.span([], [`${model.logs.length} entries`]),
          h.button(
            [
              h.OnClick(Message.PressedClearLogs()),
              h.AriaLabel('Clear log panel'),
            ],
            ['Clear'],
          ),
        ],
      ),
      ...(model.logs.length === 0
        ? [
            h.div(
              [h.Class('log-empty')],
              ['No entries yet. Connect nodes or edit the graph.'],
            ),
          ]
        : model.logs.map(entry =>
            h.div(
              [h.Class('log-row')],
              [
                h.span([h.Class(`level ${entry.level}`)], [entry.level]),
                h.span([], [entry.text]),
              ],
            ),
          )),
    ],
  )
}

function bottomPanel(
  model: Model,
  h: HtmlBuilder<Message>,
  result: ReturnType<typeof generate>,
  errors: ReturnType<typeof validate>,
): Html {
  const tabs: ReadonlyArray<readonly [Model['bottomTab'], string]> = [
    ['stats', 'Stats'],
    ['hlsl', 'HLSL'],
    ['glsl', 'GLSL'],
    ['problems', 'Problems'],
    ['logs', 'Log'],
  ]
  const content =
    model.bottomTab === 'stats'
      ? bottomStatsView(model, h, result)
      : model.bottomTab === 'problems'
        ? bottomProblemsView(h, errors)
        : model.bottomTab === 'logs'
          ? bottomLogsView(model, h)
          : bottomCodeView(model, h, result)
  return h.section(
    [h.Class('ue-bottom')],
    [
      h.div(
        [h.Class('bottom-tabs'), h.AriaLabel('Editor panels')],
        [
          tabs.map(([tab, label]) =>
            h.button(
              [
                h.OnClick(Message.ChangedBottomTab({ tab })),
                h.AriaPressed(model.bottomTab === tab ? 'true' : 'false'),
              ],
              [label],
            ),
          ),
          h.span([h.Class('tab-spacer')]),
          h.button(
            [
              h.OnClick(Message.ChangedBottomTab({ tab: 'hlsl' })),
              h.Class('tab-close'),
              h.AriaLabel('Close panel'),
            ],
            ['×'],
          ),
        ],
      ),
      h.div([h.Class('bottom-body ue-scroll')], [content]),
    ],
  )
}

function statusBarView(model: Model, h: HtmlBuilder<Message>): Html {
  const pending = model.pending.active
    ? `Connecting from ${model.pending.fromNodeId}.${model.pending.fromPort} — click an input port (Esc cancels).`
    : model.status
  return h.div(
    [h.Class('ue-statusbar')],
    [
      h.span([h.Class(`status-dot${model.pending.active ? ' pending' : ''}`)]),
      h.span([], [pending === '' ? 'Ready.' : pending]),
      h.span(
        [h.Class('status-shortcuts')],
        [
          'Del delete · Ctrl+G group · Ctrl+C/V copy · right-click canvas to add',
        ],
      ),
    ],
  )
}

function playPreviewView(model: Model, h: HtmlBuilder<Message>): Html {
  const play = Option.getOrNull(model.play)
  if (play === null) {
    return h.empty
  }
  const [r, g, b, a] = play.color
  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
  const byte = (v: number): number => Math.round(clamp01(v) * 255)
  const channel = (v: number): string => byte(v).toString(16).padStart(2, '0')
  const hex = `#${channel(r)}${channel(g)}${channel(b)}`
  const raw = (v: number): string =>
    Number.isFinite(v)
      ? v.toFixed(4)
      : v > 0
        ? '∞'
        : Number.isNaN(v)
          ? 'NaN'
          : '-∞'
  return h.div(
    [h.Class('ue-play-pop')],
    [
      h.div(
        [h.Class('ue-play-head')],
        [
          h.span([], ['▶ Play preview']),
          h.button(
            [
              h.OnClick(Message.DismissedPlay()),
              h.AriaLabel('Close play preview'),
              h.Title('Close (Esc)'),
            ],
            ['×'],
          ),
        ],
      ),
      h.div(
        [h.Class('play-checker ue-play-swatch')],
        [
          h.div([
            h.Class('h-full w-full'),
            h.Style({
              backgroundColor: `rgba(${byte(r)}, ${byte(g)}, ${byte(b)}, ${clamp01(a)})`,
            }),
          ]),
        ],
      ),
      h.div(
        [h.Class('ue-play-values')],
        [
          h.span([], ['RGBA ']),
          h.b([], [`${raw(r)}, ${raw(g)}, ${raw(b)}, ${raw(a)}`]),
          h.br([]),
          h.span([], ['HEX ']),
          h.b([], [hex]),
          h.br([]),
          h.span(
            [],
            [`Target ${model.shaderTarget.toUpperCase()} · CPU preview`],
          ),
        ],
      ),
    ],
  )
}

function colorPickerView(model: Model, h: HtmlBuilder<Message>): Html {
  const picker = Option.getOrNull(model.colorPicker)
  if (picker === null) {
    return h.empty
  }
  const groupName =
    model.groups.find(g => g.id === picker.groupId)?.name ?? picker.groupId
  const normalized = normalizeHexColor(picker.draft)
  const base = hexToRgb(picker.draft) ?? hexToRgb(picker.originalColor)
  const swatch = (label: string, color: string | null): Html =>
    h.div(
      [h.Class('flex flex-col items-center gap-1')],
      [
        h.div([
          h.Class(
            'w-8 h-8 rounded-md border ' +
              (color === null
                ? 'border-dashed border-neutral-600'
                : 'border-[#2a3240]'),
          ),
          h.Style(color === null ? {} : { backgroundColor: color }),
        ]),
        h.span(
          [h.Class('text-[9.5px] uppercase tracking-wide text-neutral-500')],
          [label],
        ),
      ],
    )
  return h.div(
    [h.Class('fixed inset-0 z-40 flex items-center justify-center')],
    [
      h.div([
        h.Class('absolute inset-0 bg-black/70 backdrop-blur-sm'),
        h.OnClick(Message.CancelledGroupColorPicker()),
      ]),
      h.div(
        [
          h.Class(
            'relative w-[300px] flex flex-col gap-3 bg-[#0e1116] border border-[#232a36] rounded-2xl shadow-2xl shadow-black/60 p-4',
          ),
        ],
        [
          h.div(
            [h.Class('flex items-baseline gap-2')],
            [
              h.span(
                [h.Class('text-[13.5px] font-semibold text-neutral-100')],
                ['Custom color'],
              ),
              h.span([h.Class('text-[11px] text-neutral-500')], [groupName]),
            ],
          ),
          h.svg(
            [
              h.Width(String(PICKER_W)),
              h.Height(String(PICKER_H)),
              h.ViewBox(`0 0 ${PICKER_W} ${PICKER_H}`),
              h.Class('block rounded-lg bg-[#0a0c10] border border-[#1c2230]'),
            ],
            [
              ...HONEYCOMB.map(cell =>
                h.polygon([
                  h.Points(cell.points),
                  h.Fill(cell.color),
                  h.Stroke(cell.color === normalized ? '#ffffff' : '#0a0c10'),
                  h.StrokeWidth(cell.color === normalized ? '2' : '1'),
                  h.Cursor('pointer'),
                  h.Class('picker-cell'),
                  h.OnClick(
                    Message.EditedGroupColorDraft({ text: cell.color }),
                  ),
                  h.AriaLabel(`Pick color ${cell.color}`),
                ]),
              ),
              ...GRAYSCALE.map(cell =>
                h.polygon([
                  h.Points(cell.points),
                  h.Fill(cell.color),
                  h.Stroke(cell.color === normalized ? '#ffffff' : '#0a0c10'),
                  h.StrokeWidth(cell.color === normalized ? '2' : '1'),
                  h.Cursor('pointer'),
                  h.Class('picker-cell'),
                  h.OnClick(
                    Message.EditedGroupColorDraft({ text: cell.color }),
                  ),
                  h.AriaLabel(`Pick grayscale ${cell.color}`),
                ]),
              ),
            ],
          ),
          h.div(
            [h.Class('flex items-center gap-2')],
            [
              h.span(
                [h.Class('w-12 text-[11.5px] text-neutral-400')],
                ['HTML'],
              ),
              h.input([
                h.Type('text'),
                h.Value(picker.draft),
                h.OnInput(text => Message.EditedGroupColorDraft({ text })),
                h.Class(
                  'flex-1 min-w-0 bg-[#12151c] border rounded-md px-2.5 py-1.5 text-[12.5px] font-mono text-neutral-100 focus:outline-none transition-colors ' +
                    (normalized === null
                      ? 'border-red-500/50'
                      : 'border-[#232a36] focus:border-sky-500/50'),
                ),
                h.AriaLabel('Color hex'),
                h.Spellcheck(false),
              ]),
              swatch('New', normalized),
              swatch('Current', picker.originalColor),
            ],
          ),
          h.div(
            [h.Class('flex items-center gap-2')],
            [
              h.span([h.Class('w-12 text-[11.5px] text-neutral-400')], ['RGB']),
              ...(
                [
                  ['R', 'r'],
                  ['G', 'g'],
                  ['B', 'b'],
                ] as const
              ).map(([label, key]) =>
                h.label(
                  [h.Class('flex items-center gap-1')],
                  [
                    h.span(
                      [h.Class('text-[10px] font-mono text-neutral-500')],
                      [label],
                    ),
                    h.input([
                      h.Type('number'),
                      h.Min('0'),
                      h.Max('255'),
                      h.Value(base === null ? '' : String(base[key])),
                      h.OnInput(valueText => {
                        const parsed = Number(valueText)
                        const from = base === null ? { r: 0, g: 0, b: 0 } : base
                        if (!Number.isFinite(parsed)) {
                          return Message.EditedGroupColorDraft({
                            text: rgbToHex(from),
                          })
                        }
                        const next = rgbFromChannels(
                          key === 'r' ? parsed : from.r,
                          key === 'g' ? parsed : from.g,
                          key === 'b' ? parsed : from.b,
                        )
                        return Message.EditedGroupColorDraft({
                          text: rgbToHex(next),
                        })
                      }),
                      h.Class(
                        'w-16 bg-[#12151c] border border-[#232a36] rounded-md px-2 py-1.5 text-[12px] text-neutral-100 focus:outline-none focus:border-sky-500/50 transition-colors',
                      ),
                      h.AriaLabel(`Color ${label}`),
                    ]),
                  ],
                ),
              ),
            ],
          ),
          h.div(
            [h.Class('flex items-center gap-2 mt-1')],
            [
              h.button(
                [
                  h.OnClick(Message.CancelledGroupColorPicker()),
                  h.Class(
                    'px-3 py-1.5 rounded-md text-[12.5px] text-neutral-300 hover:text-neutral-100 hover:bg-neutral-800/80 border border-transparent transition-colors',
                  ),
                  h.AriaLabel('Cancel custom color'),
                ],
                ['Cancel'],
              ),
              h.button(
                [
                  h.OnClick(Message.AppliedGroupColorDraft()),
                  h.Class(
                    'ml-auto bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 rounded-md px-4 py-1.5 text-[12.5px] font-medium transition-colors ' +
                      (normalized === null
                        ? 'opacity-40 pointer-events-none'
                        : ''),
                  ),
                  h.AriaLabel('Apply custom color'),
                ],
                ['OK'],
              ),
            ],
          ),
        ],
      ),
    ],
  )
}

function settingsView(model: Model, h: HtmlBuilder<Message>): Html {
  if (!model.settingsOpen) {
    return h.empty
  }
  return h.div(
    [h.Class('fixed inset-0 z-40 flex items-center justify-center')],
    [
      h.div([
        h.Class('absolute inset-0 bg-black/70 backdrop-blur-sm'),
        h.OnClick(Message.ClosedSettings()),
      ]),
      h.div(
        [
          h.Class(
            'relative w-[680px] max-h-[80vh] flex flex-col bg-[#0e1116] border border-[#232a36] rounded-2xl shadow-2xl shadow-black/60 overflow-hidden',
          ),
        ],
        [
          h.div(
            [
              h.Class(
                'flex items-center px-4 h-12 border-b border-[#1c2230] shrink-0',
              ),
            ],
            [
              h.span(
                [h.Class('text-[13.5px] font-semibold text-neutral-100')],
                ['Settings'],
              ),
              h.span(
                [h.Class('ml-3 text-[11.5px] text-neutral-500')],
                ['Keyboard shortcuts'],
              ),
              h.button(
                [
                  h.OnClick(Message.ClosedSettings()),
                  h.Class(
                    'ml-auto text-neutral-500 hover:text-neutral-100 hover:bg-neutral-800/80 rounded-md px-2 py-0.5 leading-none text-[16px] transition-colors',
                  ),
                  h.AriaLabel('Close settings'),
                ],
                ['×'],
              ),
            ],
          ),
          shortcutPlatformToggle(model, h),
          h.div(
            [h.Class('flex-1 overflow-auto min-h-0 py-1')],
            SHORTCUT_CATEGORIES.flatMap(category => [
              h.div(
                [
                  h.Class(
                    'px-4 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-500',
                  ),
                ],
                [category],
              ),
              ...SHORTCUT_COMMANDS.filter(
                command => command.category === category,
              ).map(command => shortcutRow(model, h, command)),
            ]),
          ),
          h.div(
            [
              h.Class(
                'flex items-center gap-3 px-4 py-3 border-t border-[#1c2230] shrink-0',
              ),
            ],
            [
              h.span(
                [h.Class('text-[11.5px] text-neutral-500')],
                ['Click Record, then press the keys you want. Esc cancels.'],
              ),
              h.button(
                [
                  h.OnClick(Message.ResetAllShortcuts()),
                  h.Class(
                    'ml-auto bg-[#1a2029] hover:bg-[#232b37] border border-[#2a3240] rounded-md px-3 py-1.5 text-[12px] text-neutral-200 transition-colors',
                  ),
                  h.AriaLabel('Reset all shortcuts'),
                ],
                ['Reset all'],
              ),
            ],
          ),
        ],
      ),
    ],
  )
}

function shortcutPlatformToggle(model: Model, h: HtmlBuilder<Message>): Html {
  return h.div(
    [
      h.Class(
        'flex items-center gap-2 px-4 py-2.5 border-b border-[#1c2230] shrink-0',
      ),
    ],
    [
      h.span([h.Class('text-[12px] text-neutral-400')], ['Shortcut display']),
      ...SHORTCUT_PLATFORMS.map(platform =>
        h.button(
          [
            h.OnClick(Message.ChangedShortcutPlatform({ platform })),
            h.Class(
              platform === model.shortcutPlatform
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30 rounded-md px-2.5 py-1 text-[11.5px] font-medium'
                : 'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800/80 border border-transparent rounded-md px-2.5 py-1 text-[11.5px] transition-colors',
            ),
            h.AriaPressed(
              platform === model.shortcutPlatform ? 'true' : 'false',
            ),
            h.AriaLabel(
              `${platform === 'macos' ? 'macOS' : 'Windows'} shortcut display`,
            ),
          ],
          [platform === 'macos' ? 'macOS' : 'Windows'],
        ),
      ),
    ],
  )
}

function shortcutRow(
  model: Model,
  h: HtmlBuilder<Message>,
  command: ShortcutCommand,
): Html {
  const recording = Option.getOrNull(model.recordingAction) === command.id
  const binding = bindingFor(model.keymap, command)
  const changed = !bindingsEqual(binding, command.defaultBinding)
  return h.div(
    [
      h.Class(
        'flex items-center gap-3 px-4 py-2 border-b border-[#141a23] hover:bg-white/[0.02]',
      ),
    ],
    [
      h.span(
        [h.Class('flex-1 text-[12.5px] text-neutral-200')],
        [command.label],
      ),
      recording
        ? h.span(
            [
              h.Class(
                'font-mono px-2 py-0.5 rounded-md text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 min-w-24 text-center',
              ),
            ],
            ['Press keys…'],
          )
        : h.span(
            [
              h.Class(
                'font-mono px-2 py-0.5 bg-[#161b22] border border-[#2a3140] rounded-md text-[11px] text-neutral-300 min-w-24 text-center',
              ),
            ],
            [formatShortcut(binding, model.shortcutPlatform)],
          ),
      recording
        ? h.button(
            [
              h.OnClick(Message.CancelledShortcutRecording()),
              h.Class(
                'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800/80 rounded-md px-2 py-0.5 text-[11.5px] border border-transparent transition-colors',
              ),
              h.AriaLabel(`Cancel recording for ${command.label}`),
            ],
            ['Cancel'],
          )
        : h.button(
            [
              h.OnClick(
                Message.StartedShortcutRecording({ actionId: command.id }),
              ),
              h.Class(
                'text-sky-300 hover:bg-sky-500/10 rounded-md px-2 py-0.5 text-[11.5px] font-medium border border-transparent transition-colors',
              ),
              h.AriaLabel(`Record shortcut for ${command.label}`),
            ],
            ['Record'],
          ),
      changed
        ? h.button(
            [
              h.OnClick(Message.ResetShortcut({ actionId: command.id })),
              h.Class(
                'text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800/80 rounded-md px-2 py-0.5 text-[11.5px] border border-transparent transition-colors',
              ),
              h.AriaLabel(`Reset shortcut for ${command.label}`),
            ],
            ['Reset'],
          )
        : h.empty,
    ],
  )
}

function canvasView(
  model: Model,
  h: HtmlBuilder<Message>,
  graph: Graph,
  errorPorts: Set<string>,
  nodeStatuses: ReadonlyMap<string, NodeStatus>,
): ReturnType<HtmlBuilder<Message>['div']> {
  const dragging = model.drag.mode !== 'idle'
  const activeEdges = activeEdgeIds(model)
  const marquee =
    model.drag.mode === 'marquee'
      ? worldRect(
          model.drag.startWorldX,
          model.drag.startWorldY,
          model.drag.currentWorldX,
          model.drag.currentWorldY,
        )
      : null
  const highlightedNodes = new Set([
    ...highlightedNodeIds(model),
    ...(marquee !== null ? nodesInRect(model, marquee) : []),
  ])
  const hidden = hiddenNodeIds(model)
  const collapsedRects = model.collapsed.flatMap(entry => {
    const rect = collapsedBounds(entry, model.nodes)
    return rect === null ? [] : [{ entry, rect }]
  })
  const nodeContainer = collapsedRects.reduce<
    Map<string, { x: number; y: number; width: number; height: number }>
  >((acc, { entry, rect }) => {
    entry.nodeIds.forEach(id => acc.set(id, rect))
    return acc
  }, new Map())
  const w = BASE_W / model.viewport.zoom
  const ww = BASE_H / model.viewport.zoom
  return h.div(
    [h.Class('graph-viewport')],
    [
      h.div(
        [h.Class('graph-loading')],
        [
          h.button(
            [
              h.OnClick(Message.ToggledSimulateLoading()),
              h.Class(model.simulateLoading ? 'on' : ''),
              h.AriaPressed(model.simulateLoading ? 'true' : 'false'),
              h.AriaLabel('Simulate loading'),
              h.Title('Toggle the node loading state'),
            ],
            [model.simulateLoading ? 'Loading on' : 'Loading off'],
          ),
          h.select(
            [
              h.OnChange(variant => Message.ChangedLoadingVariant({ variant })),
              h.Value(model.loadingVariant),
              h.AriaLabel('Loading variant'),
            ],
            LOADING_VARIANTS.map(variant =>
              h.option(
                [h.Value(variant)],
                [variant === 'border' ? 'Border' : 'Overlay'],
              ),
            ),
          ),
        ],
      ),
      h.div(
        [h.Class('graph-hud')],
        [
          h.span([], ['LMB select']),
          h.span([], ['MMB pan']),
          h.span([], ['Wheel zoom']),
          h.span([], ['Right-click add']),
        ],
      ),
      h.div(
        [h.Class('graph-zoom')],
        [
          h.input([
            h.Type('range'),
            h.Min(String(Math.round(ZOOM_MIN * 100))),
            h.Max(String(Math.round(ZOOM_MAX * 100))),
            h.Step('5'),
            h.Value(String(Math.round(model.viewport.zoom * 100))),
            h.OnInput(valueText => Message.ChangedZoom({ valueText })),
            h.AriaLabel('Zoom'),
          ]),
          h.span([], [`${Math.round(model.viewport.zoom * 100)}%`]),
          h.button(
            [
              h.OnClick(Message.ResetView()),
              h.AriaLabel('Reset view'),
              h.Title('Fit graph'),
            ],
            ['Fit'],
          ),
        ],
      ),
      h.svg(
        [
          h.Width('100%'),
          h.Height('100%'),
          h.ViewBox(`${model.viewport.x} ${model.viewport.y} ${w} ${ww}`),
          h.OnPointerMove((_sx, _sy) =>
            dragging
              ? Option.some(Message.MovedPointer({ x: _sx, y: _sy }))
              : Option.none(),
          ),
          h.OnPointerUp(() =>
            dragging ? Option.some(Message.EndedDrag()) : Option.none(),
          ),
          h.OnContextMenu(Message.PreventedNativeContextMenu()),
        ],
        [
          h.defs(
            [],
            [
              h.pattern(
                [
                  h.Id('dot-grid'),
                  h.Width('16'),
                  h.Height('16'),
                  h.PatternUnits('userSpaceOnUse'),
                ],
                [
                  h.path([
                    h.D('M 16 0 L 0 0 0 16'),
                    h.Fill('none'),
                    h.Stroke('#ffffff'),
                    h.StrokeOpacity('0.035'),
                    h.StrokeWidth('1'),
                  ]),
                ],
              ),
            ],
          ),
          h.rect([
            h.X(String(model.viewport.x - 2000)),
            h.Y(String(model.viewport.y - 2000)),
            h.Width(String(w + 4000)),
            h.Height(String(ww + 4000)),
            h.Fill('url(#dot-grid)'),
            h.Class('graph-canvas'),
            h.OnPointerDown(
              (
                _pointerType,
                button,
                screenX,
                screenY,
                _timeStamp,
                clientX,
                clientY,
                _pointerId,
                target,
              ) => {
                if (button === 1) {
                  return Option.some(
                    Message.StartedPan({ x: screenX, y: screenY }),
                  )
                }
                if (button === 2) {
                  const start = pointerToWorld(model, target, clientX, clientY)
                  return Option.some(
                    Message.OpenedContextMenu({
                      worldX: start.x,
                      worldY: start.y,
                      clientX,
                      clientY,
                    }),
                  )
                }
                if (button !== 0) {
                  return Option.none()
                }
                const start = pointerToWorld(model, target, clientX, clientY)
                return Option.some(
                  Message.StartedMarquee({
                    worldX: start.x,
                    worldY: start.y,
                    worldPerPixel: start.worldPerPixel,
                    screenX,
                    screenY,
                  }),
                )
              },
            ),
          ]),
          marquee !== null
            ? h.rect([
                h.X(String(marquee.minX)),
                h.Y(String(marquee.minY)),
                h.Width(String(marquee.maxX - marquee.minX)),
                h.Height(String(marquee.maxY - marquee.minY)),
                h.Fill('rgba(56,189,248,0.08)'),
                h.Stroke(HIGHLIGHT_COLOR),
                h.StrokeWidth('1'),
                h.StrokeDasharray('6 4'),
                h.PointerEvents('none'),
                h.Class('marquee'),
              ])
            : h.empty,
          ...model.groups.flatMap(group => {
            const rect = groupBounds(group, model.nodes)
            if (rect === null) {
              return []
            }
            const selected =
              Option.getOrNull(model.selectedGroupId) === group.id
            return [
              h.g(
                [h.Class('graph-group')],
                [
                  h.rect([
                    h.X(String(rect.x)),
                    h.Y(String(rect.y)),
                    h.Width(String(rect.width)),
                    h.Height(String(rect.height)),
                    h.Rx('12'),
                    h.Fill(group.color),
                    h.FillOpacity('0.06'),
                    h.Stroke(group.color),
                    h.StrokeOpacity(selected ? '0.9' : '0.45'),
                    h.StrokeWidth(selected ? '2' : '1.25'),
                    h.Cursor('pointer'),
                    h.OnClick(Message.SelectedGroup({ groupId: group.id })),
                  ]),
                  h.rect([
                    h.X(String(rect.x)),
                    h.Y(String(rect.y)),
                    h.Width(String(rect.width)),
                    h.Height(String(GROUP_HEADER)),
                    h.Rx('12'),
                    h.Fill(group.color),
                    h.FillOpacity('0.16'),
                    h.PointerEvents('none'),
                  ]),
                  h.text(
                    [
                      h.X(String(rect.x + GROUP_PAD / 2)),
                      h.Y(String(rect.y + 15)),
                      h.Fill('#dbe4ee'),
                      h.FontSize('11.5'),
                      h.FontWeight('600'),
                      h.PointerEvents('none'),
                    ],
                    [group.name],
                  ),
                  h.rect([
                    h.X(String(rect.x)),
                    h.Y(String(rect.y)),
                    h.Width(String(rect.width)),
                    h.Height(String(GROUP_HEADER)),
                    h.Fill('transparent'),
                    h.Cursor('move'),
                    h.Class('graph-group-header'),
                    h.OnClick(Message.SelectedGroup({ groupId: group.id })),
                    h.OnPointerDown((_t, button, sx, sy) =>
                      button === 0
                        ? Option.some(
                            Message.StartedGroupDrag({
                              groupId: group.id,
                              x: sx,
                              y: sy,
                            }),
                          )
                        : Option.none(),
                    ),
                  ]),
                ],
              ),
            ]
          }),
          ...collapsedRects.map(({ entry, rect }) => {
            const selected =
              Option.getOrNull(model.selectedCollapsedId) === entry.id
            return h.g(
              [h.Class('collapsed-node')],
              [
                h.rect([
                  h.X(String(rect.x)),
                  h.Y(String(rect.y)),
                  h.Width(String(rect.width)),
                  h.Height(String(rect.height)),
                  h.Rx('12'),
                  h.Fill('#141922'),
                  h.FillOpacity('0.72'),
                  h.Stroke(selected ? HIGHLIGHT_COLOR : '#39424f'),
                  h.StrokeWidth(selected ? '2' : '1.25'),
                  h.Cursor('pointer'),
                  h.OnClick(
                    Message.SelectedCollapsed({ collapsedId: entry.id }),
                  ),
                ]),
                h.rect([
                  h.X(String(rect.x)),
                  h.Y(String(rect.y)),
                  h.Width(String(rect.width)),
                  h.Height('24'),
                  h.Rx('12'),
                  h.Fill('#39424f'),
                  h.FillOpacity('0.3'),
                  h.PointerEvents('none'),
                ]),
                h.text(
                  [
                    h.X(String(rect.x + 8)),
                    h.Y(String(rect.y + 16)),
                    h.Fill('#dbe4ee'),
                    h.FontSize('11.5'),
                    h.FontWeight('600'),
                    h.PointerEvents('none'),
                  ],
                  [entry.name],
                ),
                h.text(
                  [
                    h.X(String(rect.x + 8)),
                    h.Y(String(rect.y + rect.height - 8)),
                    h.Fill('#7d8898'),
                    h.FontSize('10.5'),
                    h.PointerEvents('none'),
                  ],
                  [
                    `${entry.nodeIds.length} node${entry.nodeIds.length === 1 ? '' : 's'} collapsed`,
                  ],
                ),
              ],
            )
          }),
          ...model.edges.flatMap(edge => {
            if (isNamedRerouteLink(model, edge)) {
              return []
            }
            const from = model.nodes.find(n => n.id === edge.sourceNodeId)
            const to = model.nodes.find(n => n.id === edge.targetNodeId)
            if (from === undefined || to === undefined) {
              return []
            }
            const fromBox = nodeContainer.get(edge.sourceNodeId)
            const toBox = nodeContainer.get(edge.targetNodeId)
            if (fromBox !== undefined && toBox !== undefined) {
              return []
            }
            const p1 =
              fromBox !== undefined
                ? {
                    x: fromBox.x + fromBox.width,
                    y: fromBox.y + fromBox.height / 2,
                  }
                : portPosition(from, edge.sourcePort, 'out')
            const p2 =
              toBox !== undefined
                ? { x: toBox.x, y: toBox.y + toBox.height / 2 }
                : portPosition(to, edge.targetPort, 'in')
            if (p1 === null || p2 === null) {
              return []
            }
            const d = edgePath(p1.x, p1.y, p2.x, p2.y)
            const invalid = errorPorts.has(
              `${edge.targetNodeId}:${edge.targetPort}`,
            )
            const active = activeEdges.has(edge.id)
            const stroke = invalid
              ? '#f85149'
              : active
                ? HIGHLIGHT_COLOR
                : wireColor(model, edge)
            return [
              // A wide, invisible stroke gives the thin wire a usable hit
              // area for hover and click.
              h.path([
                h.D(d),
                h.Fill('none'),
                h.Stroke('transparent'),
                h.StrokeWidth('16'),
                h.PointerEvents('stroke'),
                h.Cursor('pointer'),
                h.Class('graph-edge'),
                h.OnClick(Message.SelectedEdge({ edgeId: edge.id })),
                h.OnDoubleClick(
                  Message.InsertedRerouteOnEdge({
                    edgeId: edge.id,
                    worldX: (p1.x + p2.x) / 2,
                    worldY: (p1.y + p2.y) / 2,
                  }),
                ),
                h.OnMouseEnter(Message.HoveredEdge({ edgeId: edge.id })),
                h.OnMouseLeave(Message.UnhoveredEdge({ edgeId: edge.id })),
              ]),
              h.path([
                h.D(d),
                h.Fill('none'),
                h.Stroke(stroke),
                h.StrokeWidth(active ? '3.5' : invalid ? '2.25' : '2'),
                h.StrokeLinecap('round'),
                h.StrokeOpacity(invalid ? '0.9' : active ? '1' : '0.85'),
                ...(invalid ? [h.StrokeDasharray('7 5')] : []),
                ...(active ? [h.Class('graph-edge-glow')] : []),
                h.PointerEvents('none'),
              ]),
            ]
          }),
          ...model.nodes.flatMap(node =>
            hidden.has(node.id)
              ? []
              : [
                  nodeView(
                    model,
                    h,
                    graph,
                    node,
                    nodeStatuses.get(node.id) ?? 'initial',
                    highlightedNodes.has(node.id),
                  ),
                ],
          ),
          model.drag.mode === 'wire'
            ? (() => {
                const drag = model.drag
                const source = model.nodes.find(n => n.id === drag.fromNodeId)
                const from =
                  source === undefined
                    ? null
                    : portPosition(source, drag.fromPort, drag.fromDirection)
                return from === null
                  ? h.empty
                  : h.path([
                      h.D(
                        String(
                          edgePath(from.x, from.y, drag.worldX, drag.worldY),
                        ),
                      ),
                      h.Fill('none'),
                      h.Stroke(HIGHLIGHT_COLOR),
                      h.StrokeWidth('2.5'),
                      h.StrokeDasharray('6 4'),
                      h.PointerEvents('none'),
                      h.Class('wire-preview'),
                    ])
              })()
            : h.empty,
        ],
      ),
      minimapView(model, h),
      contextMenuView(model, h),
      nodeMenuView(model, h),
      playPreviewView(model, h),
    ],
  )
}

function minimapView(model: Model, h: HtmlBuilder<Message>): Html {
  if (!model.minimapVisible) {
    return h.empty
  }
  const viewW = BASE_W / model.viewport.zoom
  const viewH = BASE_H / model.viewport.zoom
  const bounds = sceneBounds(model.nodes, {
    x: model.viewport.x,
    y: model.viewport.y,
    width: viewW,
    height: viewH,
  })
  const t = minimapTransform(bounds, MINIMAP_W, MINIMAP_H, MINIMAP_PAD)
  const mx = (x: number): string => String(x * t.scale + t.offsetX)
  const my = (y: number): string => String(y * t.scale + t.offsetY)
  return h.div(
    [
      h.Class(
        'minimap absolute bottom-3 right-3 z-10 bg-[#12151c]/90 backdrop-blur border border-[#232a36] rounded-xl shadow-xl shadow-black/40 p-1.5',
      ),
    ],
    [
      h.div(
        [h.Class('flex items-center justify-between px-1 pb-1')],
        [
          h.span(
            [
              h.Class(
                'text-[9.5px] font-semibold uppercase tracking-[0.14em] text-neutral-500',
              ),
            ],
            ['Minimap'],
          ),
          h.button(
            [
              h.OnClick(Message.ToggledMinimap()),
              h.Class(
                'text-neutral-500 hover:text-neutral-100 px-1 leading-none transition-colors',
              ),
              h.AriaLabel('Hide minimap'),
              h.Title('Hide minimap'),
            ],
            ['×'],
          ),
        ],
      ),
      h.svg(
        [
          h.Width(String(MINIMAP_W)),
          h.Height(String(MINIMAP_H)),
          h.ViewBox(`0 0 ${MINIMAP_W} ${MINIMAP_H}`),
          h.Class('block rounded-lg bg-[#0a0c10] border border-[#1c2230]'),
        ],
        [
          ...model.edges.flatMap(edge => {
            if (isNamedRerouteLink(model, edge)) {
              return []
            }
            const from = model.nodes.find(n => n.id === edge.sourceNodeId)
            const to = model.nodes.find(n => n.id === edge.targetNodeId)
            if (from === undefined || to === undefined) {
              return []
            }
            return [
              h.line([
                h.X1(mx(from.position.x + nodeWidth(from.type))),
                h.Y1(my(from.position.y + nodeHeight(from.type) / 2)),
                h.X2(mx(to.position.x)),
                h.Y2(my(to.position.y + nodeHeight(to.type) / 2)),
                h.Stroke('#333c49'),
                h.StrokeWidth('1'),
              ]),
            ]
          }),
          ...model.nodes.flatMap(node =>
            hiddenNodeIds(model).has(node.id)
              ? []
              : [
                  h.rect([
                    h.X(mx(node.position.x)),
                    h.Y(my(node.position.y)),
                    h.Width(
                      String(Math.max(nodeWidth(node.type) * t.scale, 3)),
                    ),
                    h.Height(
                      String(Math.max(nodeHeight(node.type) * t.scale, 2)),
                    ),
                    h.Rx('1.5'),
                    h.Fill('#222a36'),
                    h.Stroke('#3d8fc7'),
                    h.StrokeWidth('0.5'),
                  ]),
                ],
          ),
          h.rect([
            h.X(mx(model.viewport.x)),
            h.Y(my(model.viewport.y)),
            h.Width(String(Math.max(viewW * t.scale, 4))),
            h.Height(String(Math.max(viewH * t.scale, 4))),
            h.Fill('rgba(56,189,248,0.08)'),
            h.Stroke(HIGHLIGHT_COLOR),
            h.StrokeWidth('1'),
            h.Class('minimap-viewport'),
          ]),
        ],
      ),
    ],
  )
}

function contextMenuView(model: Model, h: HtmlBuilder<Message>): Html {
  const menu = Option.getOrNull(model.contextMenu)
  if (menu === null) {
    return h.empty
  }
  const query = menu.search.trim().toLowerCase()
  const types = PALETTE_TYPES.filter(type => {
    if (query === '') {
      return true
    }
    const def = NODE_REGISTRY[type]
    return (
      def.label.toLowerCase().includes(query) ||
      type.toLowerCase().includes(query)
    )
  })
  return h.div(
    [
      h.Class(
        'context-menu fixed z-30 w-60 max-h-80 overflow-auto bg-[#12151c]/95 backdrop-blur border border-[#232a36] rounded-xl shadow-2xl shadow-black/50 flex flex-col py-1',
      ),
      h.Style({ left: `${menu.clientX}px`, top: `${menu.clientY}px` }),
    ],
    [
      h.input([
        h.Type('text'),
        h.Value(menu.search),
        h.Placeholder('Search nodes…'),
        h.OnInput(text => Message.ChangedContextMenuSearch({ text })),
        h.Autofocus(true),
        h.Class(
          'bg-transparent border-b border-[#232a36] px-3 py-2 mb-1 text-[12.5px] text-neutral-100 placeholder:text-neutral-600 focus:outline-none',
        ),
        h.AriaLabel('Search nodes to add'),
      ]),
      types.length === 0
        ? h.div(
            [h.Class('px-3 py-1.5 text-[12px] text-neutral-500')],
            ['No matching nodes.'],
          )
        : h.div(
            [h.Class('flex flex-col px-1')],
            types.map(type =>
              h.button(
                [
                  h.OnClick(
                    Message.SelectedContextMenuNode({ nodeType: type }),
                  ),
                  h.Class(
                    'context-menu-item flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-sky-500/10 hover:text-sky-200 transition-colors',
                  ),
                  h.AriaLabel(`Add ${NODE_REGISTRY[type].label}`),
                ],
                [
                  h.span(
                    [h.Class('text-[12.5px] text-neutral-200')],
                    [NODE_REGISTRY[type].label],
                  ),
                  h.span(
                    [
                      h.Class('ml-auto text-[10px] px-1.5 py-0.5 rounded'),
                      h.Style({
                        backgroundColor: `${categoryColor(NODE_REGISTRY[type].category)}1f`,
                        color: categoryColor(NODE_REGISTRY[type].category),
                      }),
                    ],
                    [NODE_REGISTRY[type].category],
                  ),
                ],
              ),
            ),
          ),
    ],
  )
}

function nodeMenuView(model: Model, h: HtmlBuilder<Message>): Html {
  const menu = Option.getOrNull(model.nodeMenu)
  if (menu === null) {
    return h.empty
  }
  const node = model.nodes.find(n => n.id === menu.nodeId)
  if (node === undefined) {
    return h.empty
  }
  const actions: Array<{ label: string; message: Message }> = []
  if (node.type === 'Reroute') {
    actions.push({
      label: 'Convert to Named Reroute',
      message: Message.ConvertedRerouteToNamed({ nodeId: node.id }),
    })
  }
  if (node.type === 'NamedRerouteDeclaration') {
    actions.push({
      label: 'Add Usage',
      message: Message.AddedNamedRerouteUsage({ declarationId: node.id }),
    })
    actions.push({
      label: 'Select Usages',
      message: Message.SelectedRerouteUsages({ declarationId: node.id }),
    })
    actions.push({
      label: 'Convert to Reroute',
      message: Message.ConvertedNamedRerouteToReroute({ nodeId: node.id }),
    })
  }
  if (node.type === 'NamedRerouteUsage') {
    actions.push({
      label: 'Select Declaration',
      message: Message.SelectedRerouteDeclaration({ usageId: node.id }),
    })
    actions.push({
      label: 'Convert to Reroute',
      message: Message.ConvertedNamedRerouteToReroute({ nodeId: node.id }),
    })
  }
  if (model.selectedNodeIds.length >= 2) {
    actions.push(
      { label: 'Align left', message: Message.AlignedNodes({ mode: 'left' }) },
      {
        label: 'Align center',
        message: Message.AlignedNodes({ mode: 'centerX' }),
      },
      {
        label: 'Align right',
        message: Message.AlignedNodes({ mode: 'right' }),
      },
      { label: 'Align top', message: Message.AlignedNodes({ mode: 'top' }) },
      {
        label: 'Align middle',
        message: Message.AlignedNodes({ mode: 'centerY' }),
      },
      {
        label: 'Align bottom',
        message: Message.AlignedNodes({ mode: 'bottom' }),
      },
    )
  }
  if (model.selectedNodeIds.length >= 3) {
    actions.push(
      {
        label: 'Distribute horizontally',
        message: Message.DistributedNodes({ axis: 'horizontal' }),
      },
      {
        label: 'Distribute vertically',
        message: Message.DistributedNodes({ axis: 'vertical' }),
      },
    )
  }
  return h.div(
    [
      h.Class(
        'context-menu fixed z-30 w-56 max-h-80 overflow-auto bg-[#12151c]/95 backdrop-blur border border-[#232a36] rounded-xl shadow-2xl shadow-black/50 flex flex-col py-1',
      ),
      h.Style({ left: `${menu.clientX}px`, top: `${menu.clientY}px` }),
    ],
    [
      h.div(
        [
          h.Class(
            'px-3 py-1.5 mb-1 text-[10px] font-mono uppercase tracking-wide text-neutral-500 border-b border-[#232a36]',
          ),
        ],
        [
          `${node.id} · ${isNodeType(node.type) ? NODE_REGISTRY[node.type].label : node.type}`,
        ],
      ),
      ...actions.map(action =>
        h.button(
          [
            h.OnClick(action.message),
            h.Class(
              'context-menu-item mx-1 px-2 py-1.5 rounded-lg text-left hover:bg-sky-500/10 hover:text-sky-200 text-[12.5px] text-neutral-200 transition-colors',
            ),
          ],
          [action.label],
        ),
      ),
      h.button(
        [
          h.OnClick(Message.DismissedNodeMenu()),
          h.Class(
            'context-menu-item mx-1 mt-1 px-2 py-1.5 rounded-lg text-left hover:bg-neutral-800/70 text-[12.5px] text-neutral-500 hover:text-neutral-300 border-t border-[#232a36] transition-colors',
          ),
        ],
        ['Dismiss'],
      ),
    ],
  )
}

function rerouteNodeView(
  model: Model,
  h: HtmlBuilder<Message>,
  node: EditorNode,
  status: NodeStatus,
  highlighted: boolean,
): ReturnType<HtmlBuilder<Message>['g']> {
  const selected = model.selectedNodeIds.includes(node.id)
  const size = REROUTE_SIZE
  const isDeclaration = node.type === 'NamedRerouteDeclaration'
  const isUsage = node.type === 'NamedRerouteUsage'
  const declarationId = isDeclaration
    ? node.id
    : isUsage
      ? declarationOfUsage(model, node.id)
      : null
  const name = declarationId === null ? '' : rerouteName(model, declarationId)
  const fill = isDeclaration ? '#7c3aed' : isUsage ? '#2563eb' : '#1a2029'
  const stroke = selected
    ? HIGHLIGHT_COLOR
    : status === 'error'
      ? '#f85149'
      : status === 'warning'
        ? '#d29922'
        : isDeclaration || isUsage
          ? '#8b5cf6'
          : '#39424f'
  return h.g(
    [h.Transform(`translate(${node.position.x},${node.position.y})`)],
    [
      selected || highlighted
        ? h.circle([
            h.Cx(String(size / 2)),
            h.Cy(String(size / 2)),
            h.R(String(size / 2 + 3)),
            h.Fill('none'),
            h.Stroke(HIGHLIGHT_COLOR),
            h.StrokeWidth('2'),
            ...(selected ? [] : [h.StrokeDasharray('6 4')]),
          ])
        : h.empty,
      h.circle([
        h.Cx(String(size / 2)),
        h.Cy(String(size / 2)),
        h.R(String(size / 2)),
        h.Fill(fill),
        h.Stroke(stroke),
        h.StrokeWidth('1.5'),
        h.Cursor('grab'),
        h.OnClick(Message.SelectedNode({ nodeId: node.id })),
        h.OnPointerDown(
          (_pointerType, button, sx, sy, _timeStamp, clientX, clientY) => {
            if (button === 0) {
              return Option.some(
                Message.StartedNodeDrag({ nodeId: node.id, x: sx, y: sy }),
              )
            }
            if (button === 2) {
              return Option.some(
                Message.OpenedNodeMenu({ nodeId: node.id, clientX, clientY }),
              )
            }
            return Option.none()
          },
        ),
      ]),
      h.circle([
        h.Cx('0'),
        h.Cy(String(size / 2)),
        h.R('5'),
        h.Fill(typeColor('float')),
        h.Stroke('#0a0c10'),
        h.StrokeWidth('2'),
        h.PointerEvents('none'),
      ]),
      h.circle([
        h.Cx(String(size)),
        h.Cy(String(size / 2)),
        h.R('5'),
        h.Fill(typeColor('float')),
        h.Stroke('#0a0c10'),
        h.StrokeWidth('2'),
        h.PointerEvents('none'),
      ]),
      name !== ''
        ? h.text(
            [
              h.X(String(size / 2)),
              h.Y('-6'),
              h.Fill('#c9d1d9'),
              h.FontSize('11'),
              h.TextAnchor('middle'),
              h.PointerEvents('none'),
            ],
            [name],
          )
        : h.empty,
    ],
  )
}

function nodeView(
  model: Model,
  h: HtmlBuilder<Message>,
  graph: Graph,
  node: EditorNode,
  status: NodeStatus,
  highlighted: boolean,
): ReturnType<HtmlBuilder<Message>['g']> {
  if (isRerouteType(node.type)) {
    return rerouteNodeView(model, h, node, status, highlighted)
  }
  const selected = model.selectedNodeIds.includes(node.id)
  const height = nodeHeight(node.type)
  const label = isNodeType(node.type)
    ? NODE_REGISTRY[node.type].label
    : node.type
  const category = isNodeType(node.type)
    ? NODE_REGISTRY[node.type].category
    : 'Utility'
  const inputs = isNodeType(node.type) ? NODE_REGISTRY[node.type].inputs : []
  const outputs = isNodeType(node.type) ? NODE_REGISTRY[node.type].outputs : []
  const emphasised = status === 'error' || status === 'warning'
  const headerColor =
    status === 'error'
      ? '#f85149'
      : status === 'warning'
        ? '#d29922'
        : categoryColor(category)
  return h.g(
    [
      h.Transform(`translate(${node.position.x},${node.position.y})`),
      h.Class('node-card'),
    ],
    [
      h.rect([
        h.X('0'),
        h.Y('0'),
        h.Width(String(NODE_W)),
        h.Height(String(height)),
        h.Rx('3'),
        h.Fill('#242424'),
        h.Stroke(
          status === 'error'
            ? '#f85149'
            : status === 'warning'
              ? '#d29922'
              : '#4b4b4b',
        ),
        h.StrokeWidth(emphasised ? '1.5' : '1'),
        h.OnClick(Message.SelectedNode({ nodeId: node.id })),
      ]),
      selected
        ? h.rect([
            h.X('-4'),
            h.Y('-4'),
            h.Width(String(NODE_W + 8)),
            h.Height(String(height + 8)),
            h.Rx('4'),
            h.Fill('none'),
            h.Stroke(HIGHLIGHT_COLOR),
            h.StrokeWidth('2'),
          ])
        : highlighted
          ? h.rect([
              h.X('-4'),
              h.Y('-4'),
              h.Width(String(NODE_W + 8)),
              h.Height(String(height + 8)),
              h.Rx('4'),
              h.Fill('none'),
              h.Stroke(HIGHLIGHT_COLOR),
              h.StrokeWidth('2'),
              h.StrokeDasharray('6 4'),
              h.Class('node-highlight'),
            ])
          : h.empty,
      h.rect([
        h.X('0'),
        h.Y('0'),
        h.Width(String(NODE_W)),
        h.Height(String(HEADER_H)),
        h.Rx('3'),
        h.Fill(selected ? '#35414d' : '#303030'),
        h.FillOpacity('1'),
        h.Cursor('grab'),
        h.OnPointerDown((_t, button, sx, sy) =>
          button === 0
            ? Option.some(
                Message.StartedNodeDrag({ nodeId: node.id, x: sx, y: sy }),
              )
            : Option.none(),
        ),
      ]),
      h.rect([
        h.X('1'),
        h.Y(String(HEADER_H - 2)),
        h.Width(String(NODE_W - 2)),
        h.Height('2'),
        h.Fill(headerColor),
        h.FillOpacity('0.9'),
        h.PointerEvents('none'),
      ]),
      h.circle([
        h.Cx('11'),
        h.Cy(String(HEADER_H / 2)),
        h.R('2.5'),
        h.Fill(headerColor),
        h.PointerEvents('none'),
      ]),
      h.text(
        [
          h.X('20'),
          h.Y('19'),
          h.Fill('#e7e7e7'),
          h.FontSize('11'),
          h.FontWeight('600'),
          h.PointerEvents('none'),
        ],
        [label],
      ),
      h.text(
        [
          h.X(String(NODE_W - 11)),
          h.Y('18.5'),
          h.Fill('#6f6f6f'),
          h.FontSize('8.5'),
          h.FontFamily('ui-monospace, monospace'),
          h.TextAnchor('end'),
          h.PointerEvents('none'),
        ],
        [node.id],
      ),
      ...inputs.flatMap((port, i) => {
        const y = portY(node.type, i)
        const armed = model.pending.active
        return [
          h.circle([
            h.Cx('0'),
            h.Cy(String(y)),
            h.R(armed ? '8.5' : '6.5'),
            h.Fill(typeColor(port.valueType)),
            h.Stroke('#0a0c10'),
            h.StrokeWidth('2'),
            h.Cursor('pointer'),
            h.Class('graph-port graph-port-in'),
            h.OnPointerDown(
              (
                _pointerType,
                button,
                screenX,
                screenY,
                _timeStamp,
                clientX,
                clientY,
                _pointerId,
                target,
              ) => {
                if (button !== 0) {
                  return Option.none()
                }
                const start = pointerToWorld(model, target, clientX, clientY)
                return Option.some(
                  Message.StartedWireDrag({
                    nodeId: node.id,
                    port: port.name,
                    direction: 'in',
                    screenX,
                    screenY,
                    worldX: start.x,
                    worldY: start.y,
                    clientX,
                    clientY,
                  }),
                )
              },
            ),
            h.OnPointerUp(() =>
              Option.some(
                Message.DroppedWireOnPort({ nodeId: node.id, port: port.name }),
              ),
            ),
          ]),
          h.text(
            [
              h.X('15'),
              h.Y(String(y + 4)),
              h.Fill('#97a3b4'),
              h.FontSize('11'),
              h.PointerEvents('none'),
            ],
            [port.name],
          ),
        ]
      }),
      ...(node.type === 'Float'
        ? [
            h.text(
              [
                h.X('15'),
                h.Y(String(portY(node.type, 0) + 4)),
                h.Fill('#cdd6e4'),
                h.FontSize('11'),
                h.FontFamily('ui-monospace, monospace'),
                h.PointerEvents('none'),
              ],
              [
                String(
                  typeof node.params.value === 'number' ? node.params.value : 0,
                ),
              ],
            ),
          ]
        : []),
      ...outputs.flatMap((port, i) => {
        const y = portY(node.type, i)
        const isArmed =
          model.pending.active &&
          model.pending.fromNodeId === node.id &&
          model.pending.fromPort === port.name
        return [
          h.text(
            [
              h.X(String(NODE_W - 15)),
              h.Y(String(y + 4)),
              h.Fill('#97a3b4'),
              h.FontSize('11'),
              h.TextAnchor('end'),
              h.PointerEvents('none'),
            ],
            [port.name],
          ),
          h.circle([
            h.Cx(String(NODE_W)),
            h.Cy(String(y)),
            h.R(isArmed ? '9.5' : '6.5'),
            h.Fill(typeColor(port.valueType)),
            h.Stroke(isArmed ? '#ffffff' : '#0a0c10'),
            h.StrokeWidth('2'),
            h.Cursor('pointer'),
            h.Class('graph-port graph-port-out'),
            h.OnPointerDown(
              (
                _pointerType,
                button,
                screenX,
                screenY,
                _timeStamp,
                clientX,
                clientY,
                _pointerId,
                target,
              ) => {
                if (button !== 0) {
                  return Option.none()
                }
                const start = pointerToWorld(model, target, clientX, clientY)
                return Option.some(
                  Message.StartedWireDrag({
                    nodeId: node.id,
                    port: port.name,
                    direction: 'out',
                    screenX,
                    screenY,
                    worldX: start.x,
                    worldY: start.y,
                    clientX,
                    clientY,
                  }),
                )
              },
            ),
            h.OnPointerUp(() =>
              Option.some(
                Message.DroppedWireOnPort({ nodeId: node.id, port: port.name }),
              ),
            ),
          ]),
        ]
      }),
      node.type === 'Preview' ? previewSwatch(graph, h, node) : h.empty,
      nodeStatusIndicator(h, status, model.loadingVariant, NODE_W, height),
    ],
  )
}

// Live swatch for Preview nodes: the numeric value flowing through the
// card, clamped to [0,1] like an 8-bit UNORM target (scalars render as
// grayscale; float2/3/4 map onto RGB(A) with alpha defaulting to 1).
// Scene/GPU-dependent values and broken graphs get an explicit
// "unavailable" state instead of an invented color.
function previewSwatch(
  graph: Graph,
  h: HtmlBuilder<Message>,
  node: EditorNode,
): Html {
  const y = HEADER_H + PAD + ROW_H + 6
  const geometry = [
    h.X('9'),
    h.Y(String(y)),
    h.Width(String(NODE_W - 18)),
    h.Height('36'),
    h.Rx('5'),
    h.Class('node-preview'),
    h.PointerEvents('none'),
  ]
  const result = evaluateNode(graph, node.id)
  if (!result.ok) {
    return h.rect([
      ...geometry,
      h.Fill('#0a0c10'),
      h.Stroke('#f85149'),
      h.StrokeDasharray('4 3'),
      h.AriaLabel(`${node.id} preview unavailable`),
    ])
  }
  const v = result.value
  const byte = (x: number | undefined): number =>
    Math.round(Math.min(1, Math.max(0, x ?? 0)) * 255)
  const alpha = v.length >= 4 ? Math.min(1, Math.max(0, v[3] ?? 0)) : 1
  const fill = `rgba(${byte(v[0])}, ${byte(v.length >= 2 ? v[1] : v[0])}, ${byte(v.length >= 3 ? v[2] : 0)}, ${alpha})`
  return h.rect([
    ...geometry,
    h.Fill(fill),
    h.Stroke('#272e3a'),
    h.AriaLabel(`${node.id} preview swatch`),
  ])
}

const INSPECTOR_BUTTON =
  'bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded px-3 py-1'

function rerouteInspector(
  h: HtmlBuilder<Message>,
  model: Model,
  node: EditorNode,
): ReturnType<HtmlBuilder<Message>['div']> {
  if (node.type === 'NamedRerouteDeclaration') {
    return h.div(
      [h.Class('flex flex-col gap-2')],
      [
        h.div(
          [h.Class('text-neutral-400')],
          [`Reroute Declaration (${node.id})`],
        ),
        h.label(
          [h.Class('flex items-center gap-2')],
          [
            h.span([h.Class('w-12 text-neutral-400')], ['Name']),
            h.input([
              h.Type('text'),
              h.Value(rerouteName(model, node.id)),
              h.OnInput(name =>
                Message.RenamedReroute({ declarationId: node.id, name }),
              ),
              h.Class(
                'w-full bg-[#12151c] border border-[#232a36] rounded-md px-2.5 py-1.5 text-[12.5px] text-neutral-100 focus:outline-none focus:border-sky-500/50 transition-colors',
              ),
              h.AriaLabel('Reroute name'),
            ]),
          ],
        ),
        h.button(
          [
            h.OnClick(
              Message.AddedNamedRerouteUsage({ declarationId: node.id }),
            ),
            h.Class(INSPECTOR_BUTTON),
          ],
          ['Add usage'],
        ),
        h.button(
          [
            h.OnClick(
              Message.SelectedRerouteUsages({ declarationId: node.id }),
            ),
            h.Class(INSPECTOR_BUTTON),
          ],
          ['Select usages'],
        ),
        h.button(
          [
            h.OnClick(
              Message.ConvertedNamedRerouteToReroute({ nodeId: node.id }),
            ),
            h.Class(INSPECTOR_BUTTON),
          ],
          ['Convert to reroute'],
        ),
        h.button(
          [
            h.OnClick(Message.RequestedDeleteSelection()),
            h.Class(
              'bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-md px-3 py-1.5 transition-colors',
            ),
          ],
          ['Delete node'],
        ),
      ],
    )
  }
  if (node.type === 'NamedRerouteUsage') {
    const declarationId = declarationOfUsage(model, node.id)
    const name =
      declarationId === null ? 'Reroute' : rerouteName(model, declarationId)
    return h.div(
      [h.Class('flex flex-col gap-2')],
      [
        h.div([h.Class('text-neutral-400')], [`Reroute Usage (${node.id})`]),
        h.div(
          [h.Class('text-neutral-500 text-xs')],
          [`Declaration: ${declarationId ?? 'none'} · ${name}`],
        ),
        h.button(
          [
            h.OnClick(Message.SelectedRerouteDeclaration({ usageId: node.id })),
            h.Class(INSPECTOR_BUTTON),
          ],
          ['Select declaration'],
        ),
        h.button(
          [
            h.OnClick(
              Message.ConvertedNamedRerouteToReroute({ nodeId: node.id }),
            ),
            h.Class(INSPECTOR_BUTTON),
          ],
          ['Convert to reroute'],
        ),
        h.button(
          [
            h.OnClick(Message.RequestedDeleteSelection()),
            h.Class(
              'bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-md px-3 py-1.5 transition-colors',
            ),
          ],
          ['Delete node'],
        ),
      ],
    )
  }
  return h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.div([h.Class('text-neutral-400')], [`Reroute (${node.id})`]),
      h.button(
        [
          h.OnClick(Message.ConvertedRerouteToNamed({ nodeId: node.id })),
          h.Class(INSPECTOR_BUTTON),
        ],
        ['Convert to Named Reroute'],
      ),
      h.button(
        [
          h.OnClick(Message.RequestedDeleteSelection()),
          h.Class('bg-red-900 hover:bg-red-800 text-white rounded px-3 py-1'),
        ],
        ['Delete node'],
      ),
    ],
  )
}

function collapsedInspector(
  h: HtmlBuilder<Message>,
  entry: CollapsedNode,
): ReturnType<HtmlBuilder<Message>['div']> {
  return h.div(
    [h.Class('px-4 py-3.5 border-b border-[#161c26] max-h-64 overflow-auto')],
    [
      h.div(
        [
          h.Class(
            'text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500 mb-3',
          ),
        ],
        ['Collapsed Nodes'],
      ),
      h.div(
        [h.Class('flex flex-col gap-3')],
        [
          h.label(
            [h.Class('flex items-center gap-2')],
            [
              h.span([h.Class('w-12 text-neutral-400')], ['Name']),
              h.input([
                h.Type('text'),
                h.Value(entry.name),
                h.OnInput(name =>
                  Message.RenamedCollapsed({ collapsedId: entry.id, name }),
                ),
                h.Class(
                  'w-full bg-[#12151c] border border-[#232a36] rounded-md px-2.5 py-1.5 text-[12.5px] text-neutral-100 focus:outline-none focus:border-sky-500/50 transition-colors',
                ),
                h.AriaLabel('Collapsed name'),
              ]),
            ],
          ),
          h.div(
            [h.Class('text-neutral-500 text-xs')],
            [
              `${entry.nodeIds.length} hidden node${entry.nodeIds.length === 1 ? '' : 's'}`,
            ],
          ),
          h.button(
            [
              h.OnClick(Message.ExpandedCollapsed({ collapsedId: entry.id })),
              h.Class(INSPECTOR_BUTTON),
            ],
            ['Expand'],
          ),
          h.button(
            [
              h.OnClick(Message.RequestedDeleteSelection()),
              h.Class(
                'bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-md px-3 py-1.5 transition-colors',
              ),
            ],
            ['Delete container'],
          ),
        ],
      ),
    ],
  )
}

function groupInspector(
  h: HtmlBuilder<Message>,
  group: Group,
): ReturnType<HtmlBuilder<Message>['div']> {
  return h.div(
    [h.Class('px-4 py-3.5 border-b border-[#161c26] max-h-64 overflow-auto')],
    [
      h.div(
        [
          h.Class(
            'text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500 mb-3',
          ),
        ],
        ['Group'],
      ),
      h.div(
        [h.Class('flex flex-col gap-3')],
        [
          h.label(
            [h.Class('flex items-center gap-2')],
            [
              h.span([h.Class('w-12 text-neutral-400')], ['Name']),
              h.input([
                h.Type('text'),
                h.Value(group.name),
                h.OnInput(name =>
                  Message.RenamedGroup({ groupId: group.id, name }),
                ),
                h.Class(
                  'w-full bg-[#12151c] border border-[#232a36] rounded-md px-2.5 py-1.5 text-[12.5px] text-neutral-100 focus:outline-none focus:border-sky-500/50 transition-colors',
                ),
                h.AriaLabel('Group name'),
              ]),
            ],
          ),
          h.div(
            [h.Class('flex items-center gap-2')],
            [
              h.span([h.Class('w-12 text-neutral-400')], ['Color']),
              h.div(
                [h.Class('flex flex-wrap gap-1')],
                GROUP_COLORS.map(color =>
                  h.button(
                    [
                      h.OnClick(
                        Message.ChangedGroupColor({ groupId: group.id, color }),
                      ),
                      h.Class(
                        color === group.color
                          ? 'w-5 h-5 rounded border-2 border-white'
                          : 'w-5 h-5 rounded border border-neutral-600',
                      ),
                      h.Style({ backgroundColor: color }),
                      h.AriaLabel(`Set group color ${color}`),
                    ],
                    [' '],
                  ),
                ),
              ),
            ],
          ),
          h.button(
            [
              h.OnClick(Message.OpenedGroupColorPicker({ groupId: group.id })),
              h.Class(
                'self-start text-[11.5px] text-sky-300 hover:bg-sky-500/10 border border-transparent rounded-md px-2 py-0.5 transition-colors',
              ),
              h.AriaLabel(`Open custom color picker for ${group.name}`),
              h.Title('Pick any color'),
            ],
            ['Custom…'],
          ),
          h.div(
            [h.Class('text-neutral-500 text-xs')],
            [
              `${group.nodeIds.length} node${group.nodeIds.length === 1 ? '' : 's'}`,
            ],
          ),
          h.button(
            [
              h.OnClick(Message.PressedUngroupSelection()),
              h.Class(
                'bg-[#1a2029] hover:bg-[#232b37] border border-[#2a3240] rounded-md px-3 py-1.5 text-[12.5px] text-neutral-200 transition-colors',
              ),
              h.AriaLabel('Ungroup group'),
            ],
            ['Ungroup'],
          ),
        ],
      ),
    ],
  )
}

const PARAM_INPUT_CLASS =
  'w-full bg-[#12151c] border border-[#232a36] rounded-md px-2.5 py-1.5 text-[12.5px] text-neutral-100 focus:outline-none focus:border-sky-500/50 transition-colors'

function nodePortSummary(h: HtmlBuilder<Message>, node: EditorNode): Html {
  if (!isNodeType(node.type)) {
    return h.empty
  }
  const def = NODE_REGISTRY[node.type]
  const rows = [
    ...def.inputs.map(port => ({ ...port, direction: 'in' as const })),
    ...def.outputs.map(port => ({ ...port, direction: 'out' as const })),
  ]
  if (rows.length === 0) {
    return h.empty
  }
  return h.div(
    [h.Class('detail-ports')],
    [
      h.div([h.Class('detail-subhead')], ['Inputs']),
      ...def.inputs.map(port =>
        h.div(
          [h.Class('detail-pin')],
          [
            h.span([
              h.Class('dot'),
              h.Style({ backgroundColor: typeColor(port.valueType) }),
            ]),
            h.span([], [port.name]),
            h.span([h.Class('type')], [port.valueType]),
          ],
        ),
      ),
      def.outputs.length === 0
        ? h.empty
        : h.div([h.Class('detail-subhead')], ['Outputs']),
      ...def.outputs.map(port =>
        h.div(
          [h.Class('detail-pin')],
          [
            h.span([
              h.Class('dot'),
              h.Style({ backgroundColor: typeColor(port.valueType) }),
            ]),
            h.span([], [port.name]),
            h.span([h.Class('type')], [port.valueType]),
          ],
        ),
      ),
    ],
  )
}

function inspectorFor(
  h: HtmlBuilder<Message>,
  node: EditorNode,
): ReturnType<HtmlBuilder<Message>['div']> {
  const def = isNodeType(node.type) ? NODE_REGISTRY[node.type] : undefined
  const paramDefs = def !== undefined ? def.paramDefs : undefined
  // Nodes with paramDefs (enum dropdowns like Sample Texture 2D's Type and
  // Space) render from the registry; the Float family keeps its fixed
  // numeric key rows.
  const keys =
    paramDefs !== undefined
      ? []
      : node.type === 'Float'
        ? ['value']
        : node.type === 'Float2'
          ? ['x', 'y']
          : node.type === 'Float3'
            ? ['x', 'y', 'z']
            : node.type === 'Float4'
              ? ['x', 'y', 'z', 'w']
              : []
  const enumRow = (pDef: {
    key: string
    label: string
    options: ReadonlyArray<{ value: number; label: string }>
  }) => {
    const raw = node.params[pDef.key]
    const current = typeof raw === 'number' ? raw : 0
    return h.label(
      [h.Class('flex items-center gap-2')],
      [
        h.span([h.Class('w-16 text-neutral-400')], [pDef.label]),
        h.select(
          [
            h.OnChange(value =>
              Message.UpdatedParam({
                nodeId: node.id,
                key: pDef.key,
                valueText: value,
              }),
            ),
            h.Value(String(current)),
            h.Class(PARAM_INPUT_CLASS + ' cursor-pointer'),
            h.AriaLabel(`${node.id} ${pDef.key}`),
          ],
          pDef.options.map(option =>
            h.option([h.Value(String(option.value))], [option.label]),
          ),
        ),
      ],
    )
  }
  const numberRow = (key: string, labelWidth = 'w-12') => {
    const raw = node.params[key]
    const current = typeof raw === 'number' ? raw : 0
    return h.label(
      [h.Class('flex items-center gap-2')],
      [
        h.span([h.Class(`${labelWidth} text-neutral-400`)], [key]),
        h.input([
          h.Type('number'),
          h.Value(String(current)),
          h.OnInput(value =>
            Message.UpdatedParam({
              nodeId: node.id,
              key,
              valueText: value,
            }),
          ),
          h.Class(PARAM_INPUT_CLASS),
          h.AriaLabel(`${node.id} ${key}`),
        ]),
      ],
    )
  }
  const codeRow = (pDef: { key: string; label: string }) => {
    const raw = node.params[pDef.key]
    const current = typeof raw === 'string' ? raw : ''
    return h.label(
      [h.Class('flex flex-col gap-1')],
      [
        h.span([h.Class('text-neutral-400')], [pDef.label]),
        h.textarea([
          h.OnInput(value =>
            Message.UpdatedParam({
              nodeId: node.id,
              key: pDef.key,
              valueText: value,
            }),
          ),
          h.Value(current),
          h.Class('param-code'),
          h.AriaLabel(`${node.id} ${pDef.key}`),
        ]),
      ],
    )
  }
  const rows =
    paramDefs !== undefined
      ? paramDefs.map(pDef =>
          pDef.kind === 'enum'
            ? enumRow(pDef)
            : pDef.kind === 'code'
              ? codeRow(pDef)
              : numberRow(pDef.key, 'w-16'),
        )
      : keys.map(key => numberRow(key))
  return h.div(
    [h.Class('flex flex-col gap-2')],
    [
      h.div([h.Class('text-neutral-400')], [`${node.type} (${node.id})`]),
      nodePortSummary(h, node),
      ...rows,
      rows.length === 0
        ? h.div(
            [h.Class('text-neutral-500')],
            ['No editable values. Connect its ports.'],
          )
        : h.empty,
      h.button(
        [
          h.OnClick(Message.RequestedDeleteSelection()),
          h.Class(
            'bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-md px-3 py-1.5 mt-1 transition-colors',
          ),
        ],
        ['Delete node'],
      ),
    ],
  )
}
