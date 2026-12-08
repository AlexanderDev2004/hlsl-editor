import { type Command, Head, View } from '@effect/ui'
import { Html } from '@effect/ui/html'

import { LoadGraph, LoadSettings } from './commands'
import { legacyH } from './legacy-html'
import { Message } from './message'
import { Model, emptyModel } from './model'
import { subscriptions } from './subscriptions'
import { update } from './update'
import { view } from './view'

export const App = Html.component({
  name: 'ShaderGraphEditor',
  model: Model,
  message: Message,
}).make({
  init: $ => $.set(emptyModel()).run(LoadGraph.make()).run(LoadSettings.make()),
  update: ($, message) => {
    const result = update($.model, message)
    let step = $.set(result.model)
    for (const command of result.commands ?? []) {
      step = step.run(command as Command.Command<Message>)
    }
    return step
  },
  subscriptions: ({ model }) => subscriptions(model),
  head: ({ model }) => [
    Head.title(`HLSL = GLSL — ${model.nodes.length} nodes`),
  ],
  view: (h, model) =>
    view(model, legacyH(h)).body as View.Content<Message, never>,
})
