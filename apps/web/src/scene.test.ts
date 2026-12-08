import { Option } from 'effect'
import {
  all,
  click,
  expect,
  expectAll,
  first,
  given,
  role,
  scene,
  selector,
  text,
  type,
} from './scene-harness'
import { describe, test } from 'vitest'

import { seedModel } from './main'

describe('editor view', () => {
  test('header, panels, and seeded HLSL render', () => {
    scene(
      given(seedModel()),
      expect(text('M_ShaderGraph')).toExist(),
      expect(role('button', { name: 'Save' })).toExist(),
      expect(role('button', { name: 'Play' })).toExist(),
      expect(text('Details')).toExist(),
      expect(text('Palette')).toExist(),
      expect(text('Stats')).toExist(),
      click(role('button', { name: 'HLSL' })),
      expect(text('fragment.hlsl')).toExist(),
      expect(selector('pre')).toContainText('float4 main() : SV_Target'),
    )
  })

  test('switching the shader target renders GLSL code', () => {
    scene(
      given(seedModel()),
      click(role('button', { name: 'GLSL target' })),
      expect(text('fragment.glsl')).toExist(),
      expect(selector('pre')).toContainText('#version 300 es'),
      expect(selector('pre')).toContainText(
        'fragColor = vec4(v2, v2, v2, v2);',
      ),
      expect(role('button', { name: 'Copy GLSL' })).toExist(),
    )
  })

  test('adding a node through the palette updates the canvas', () => {
    scene(
      given(seedModel()),
      click(role('button', { name: 'Add Float' })),
      expect(text('Added Float (n5).')).toExist(),
    )
  })

  test('node search filters and selects a matching node', () => {
    scene(
      given(seedModel()),
      type(role('searchbox', { name: 'Search palette' }), 'mult'),
      expect(role('button', { name: 'Add Multiply' })).toExist(),
      click(role('button', { name: 'Add Multiply' })),
      expect(text('Added Multiply (n5).')).toExist(),
    )
  })

  test('zoom slider drives the viewport zoom', () => {
    scene(
      given(seedModel()),
      type(role('slider', { name: 'Zoom' }), '150'),
      expect(text('150%')).toExist(),
    )
  })

  test('simulate loading renders the border variant on every node', () => {
    scene(
      given(seedModel()),
      click(role('button', { name: 'Simulate loading' })),
      expectAll(all.selector('.node-status-border')).toHaveCount(4),
    )
  })

  test('overlay loading variant renders a spinner on every node', () => {
    scene(
      given({
        ...seedModel(),
        simulateLoading: true,
        loadingVariant: 'overlay',
      }),
      expectAll(all.selector('.node-status-spinner')).toHaveCount(4),
    )
  })

  test('clicking an edge selects it for deletion', () => {
    scene(
      given(seedModel()),
      click(first(selector('.graph-edge'))),
      expect(text('Selected edge e1. Press Delete to remove it.')).toExist(),
    )
  })

  test('the minimap can be hidden and shown again', () => {
    scene(
      given(seedModel()),
      expect(selector('.minimap')).toBeAbsent(),
      click(role('button', { name: 'Show minimap' })),
      expect(selector('.minimap')).toExist(),
      expect(selector('.minimap-viewport')).toExist(),
      click(first(role('button', { name: 'Hide minimap' }))),
      expect(selector('.minimap')).toBeAbsent(),
    )
  })

  test('a selected group draws a frame and opens the group inspector', () => {
    scene(
      given({
        ...seedModel(),
        groups: [
          { id: 'g1', name: 'Group 1', color: '#58a6ff', nodeIds: ['n1'] },
        ],
        selectedGroupId: Option.some('g1'),
        nextGroup: 2,
      }),
      expect(selector('.graph-group')).toExist(),
      expect(role('textbox', { name: 'Group name' })).toExist(),
      click(role('button', { name: 'Ungroup group' })),
      expect(selector('.graph-group')).toBeAbsent(),
    )
  })

  test('invalid graph shows an error state instead of code', () => {
    scene(
      given({
        ...seedModel(),
        nodes: [],
        edges: [],
        outputNodeId: Option.none(),
      }),
      click(role('button', { name: 'Problems' })),
      expect(selector('.problem-row')).toExist(),
      click(role('button', { name: 'HLSL' })),
      expect(text('Graph is invalid. Fix the problems below.')).toExist(),
    )
  })

  test('settings show commands, record state, and macOS display mode', () => {
    scene(
      given({ ...seedModel(), shortcutPlatform: 'macos' }),
      click(role('button', { name: 'Settings' })),
      expect(text('Shortcut display')).toExist(),
      expect(text('⌘C')).toExist(),
      click(role('button', { name: 'Record shortcut for Copy selection' })),
      expect(text('Press keys…')).toExist(),
      click(role('button', { name: 'Cancel recording for Copy selection' })),
      click(role('button', { name: 'Close settings' })),
      expect(text('Shortcut display')).toBeAbsent(),
    )
  })

  test('the group custom color picker renders wheel, fields, and actions', () => {
    scene(
      given({
        ...seedModel(),
        groups: [
          { id: 'g1', name: 'Group 1', color: '#58a6ff', nodeIds: ['n1'] },
        ],
        nextGroup: 2,
        colorPicker: Option.some({
          groupId: 'g1',
          originalColor: '#58a6ff',
          draft: '#ff8800',
        }),
      }),
      expect(text('Custom color')).toExist(),
      expect(role('textbox', { name: 'Color hex' })).toExist(),
      expect(role('spinbutton', { name: 'Color R' })).toExist(),
      expect(role('button', { name: 'Apply custom color' })).toExist(),
      click(role('button', { name: 'Cancel custom color' })),
      expect(text('Custom color')).toBeAbsent(),
    )
  })

  test('Play previews the evaluated color and closes', () => {
    scene(
      given(seedModel()),
      click(role('button', { name: 'Play' })),
      expect(text('▶ Play preview')).toExist(),
      expect(selector('.play-checker')).toExist(),
      // Seed graph: Float(2) * Float(5) = 10, splatted to float4.
      expect(text('10.0000')).toExist(),
      click(role('button', { name: 'Close play preview' })),
      expect(selector('.play-checker')).toBeAbsent(),
    )
  })

  test('Play on a broken graph shows guidance instead of a preview', () => {
    scene(
      given({
        ...seedModel(),
        nodes: [],
        edges: [],
        outputNodeId: Option.none(),
      }),
      click(role('button', { name: 'Play' })),
      expect(text('Cannot play: fix 1 problem first.')).toExist(),
      expect(selector('.play-checker')).toBeAbsent(),
    )
  })

  test('the log panel lists entries, clears, and hides', () => {
    scene(
      given({
        ...seedModel(),
        logs: [
          {
            id: 2,
            level: 'error',
            text: 'Type mismatch: Expected float, Received float3.',
          },
          { id: 1, level: 'system', text: 'Session console ready.' },
        ],
        nextLogId: 3,
      }),
      click(role('button', { name: 'Log' })),
      expect(text('Type mismatch: Expected float, Received float3.')).toExist(),
      expect(text('Session console ready.')).toExist(),
      click(role('button', { name: 'Clear log panel' })),
      expect(
        text('No entries yet. Connect nodes or edit the graph.'),
      ).toExist(),
      click(role('button', { name: 'HLSL' })),
      expect(text('Session console ready.')).toBeAbsent(),
      click(role('button', { name: 'Log' })),
      expect(text('No entries yet. Connect nodes or edit the graph.')).toExist(),
    )
  })

  test('a collapsed selection hides members behind a container', () => {
    scene(
      given({
        ...seedModel(),
        collapsed: [{ id: 'c1', name: 'Inputs', nodeIds: ['n1', 'n2'] }],
        selectedCollapsedId: Option.some('c1'),
        nextCollapsed: 2,
      }),
      expect(selector('.collapsed-node')).toExist(),
      expect(role('textbox', { name: 'Collapsed name' })).toExist(),
      click(role('button', { name: 'Expand' })),
      expect(selector('.collapsed-node')).toBeAbsent(),
    )
  })


})

describe('texture and scene nodes', () => {
  test('a Preview node renders a swatch band on its card', () => {
    scene(
      given({
        ...seedModel(),
        nodes: [
          ...seedModel().nodes,
          {
            id: 'n5',
            type: 'Preview',
            position: { x: 620, y: 300 },
            params: {},
          },
        ],
        nextNode: 6,
      }),
      expect(selector('.node-preview')).toExist(),
      // Unconnected previews state that instead of inventing a color.
      expect(selector('[aria-label="n5 preview unavailable"]')).toExist(),
    )
  })

  test('a connected Preview swatch shows the value flowing through', () => {
    // Preview sits between n1 and the Multiply so it feeds the output.
    scene(
      given({
        ...seedModel(),
        nodes: [
          ...seedModel().nodes,
          {
            id: 'n5',
            type: 'Preview',
            position: { x: 620, y: 300 },
            params: {},
          },
        ],
        edges: [
          ...seedModel().edges.filter(e => e.id !== 'e1'),
          {
            id: 'e9',
            sourceNodeId: 'n1',
            sourcePort: 'out',
            targetNodeId: 'n5',
            targetPort: 'in',
          },
          {
            id: 'e10',
            sourceNodeId: 'n5',
            sourcePort: 'out',
            targetNodeId: 'n3',
            targetPort: 'a',
          },
        ],
        nextNode: 6,
      }),
      expect(selector('[aria-label="n5 preview swatch"]')).toExist(),
    )
  })

  test('Sample Texture 2D shows Type and Space dropdowns in the Inspector', () => {
    scene(
      given({
        ...seedModel(),
        nodes: [
          ...seedModel().nodes,
          {
            id: 'n5',
            type: 'SampleTexture2D',
            position: { x: 100, y: 100 },
            params: { Type: 0, Space: 0 },
          },
        ],
        selectedNodeIds: ['n5'],
      }),
      expect(text('SampleTexture2D (n5)')).toExist(),
      expect(role('combobox', { name: 'n5 Type' })).toExist(),
      expect(role('combobox', { name: 'n5 Space' })).toExist(),
    )
  })
})
