<script setup lang="ts">
import { desk, standalone } from '../app/desk'
import Performance from './Performance.vue'
import { bundled, visionModels } from '../web/models'
const d = desk()
</script>

<template>
  <Performance
    :director="d.stage.director"
    :standalone="standalone"
    :bundled="bundled"
    :visible="d.ui.window.studio && d.ui.tab === 'perform' && !d.ui.clean && !d.ui.loading"
    :models="standalone ? visionModels : undefined"
    :install="standalone ? undefined : d.prepareTracker"
    :tracker="standalone || d.ui.data?.tracker"
    :body="standalone || d.ui.data?.body_tracker"
    :hands="standalone || d.ui.data?.hand_tracker"
    :expressions="d.ui.caps.expressions"
    @expression="name => d.stage.avatar?.action?.(name, true)"
  />
</template>
