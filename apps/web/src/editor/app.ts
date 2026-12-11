import { type Command, Head, View } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { generate } from '@hlsl-editor/shader-compiler'

import { LoadInitialGraph, LoadSettings } from './commands'
import { legacyH } from './legacy-html'
import { Message } from './message'
import { Model, emptyModel, toDomainGraph } from './model'
import { syncPreview } from './preview'
import { subscriptions } from './subscriptions'
import { update } from './update'
import { view } from './view'

export const App = Html.component({
  name: 'ShaderGraphEditor',
  model: Model,
  message: Message,
}).make({
  init: $ => $.set(emptyModel()).run(LoadInitialGraph.make()).run(LoadSettings.make()),
  update: ($, message) => {
    const result = update($.model, message)
    let step = $.set(result.model)
    for (const command of result.commands ?? []) {
      step = step.run(command as Command.Command<Message>)
    }
    // The viewport always renders GLSL (WebGL2), independently of the
    // selected code-panel target. Invalid graphs keep the last good shader.
    const preview = generate(toDomainGraph(result.model), 'glsl')
    syncPreview(preview.ok ? preview.code : null, result.model.previewMesh)
    return step
  },
  subscriptions: ({ model }) => subscriptions(model),
  head: ({ model }) => [
    Head.title(`HLSL = GLSL — ${model.nodes.length} nodes`),
  ],
  view: (h, model) =>
    view(model, legacyH(h)).body as View.Content<Message, never>,
})
