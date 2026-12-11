import { Effect, Layer } from 'effect'

import { BrowserHost } from '@effect/ui/html'

import { enablePreview } from './editor/preview'
import { App } from './main'

enablePreview()

const application = BrowserHost.mount(App, {}, document.getElementById('root')!)

Layer.launch(application).pipe(Effect.runFork)
