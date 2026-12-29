<script setup lang="ts">
import { ScanFace, PersonStanding } from '@lucide/vue'
import { desk } from '../../app/desk'

const d = desk()
</script>
<template>
  <p v-if="d.stats.upperOnly" class="note">此角色仅有上半身立绘。</p>
  <div v-else class="tabs framing" role="group" aria-label="人物视角">
    <button type="button" :aria-pressed="d.stats.view === 'full'" @click="d.stage.setView('full')">
      <PersonStanding :size="16" />全身
    </button>
    <button type="button" :aria-pressed="d.stats.view === 'upper'" @click="d.stage.setView('upper')">
      <ScanFace :size="16" />上半身
    </button>
  </div>
</template>
