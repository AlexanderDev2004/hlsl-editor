import { BrowserHost } from '@effect/ui/html'
import { Effect, Layer } from 'effect'

import { App } from './main'

const application = BrowserHost.mount(App, {}, document.getElementById('root')!)

Layer.launch(application).pipe(Effect.runFork)
