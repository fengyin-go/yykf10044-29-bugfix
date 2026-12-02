<template>
  <section class="domain-panel" data-testid="fertilizer-panel">
    <h3 class="panel-title">样本凭据核对与配肥办理</h3>

    <div class="panel-toolbar">
      <label class="inline-field">
        <span>现场核对样地</span>
        <input v-model="plotInput" data-testid="plot-check-input" placeholder="如 PLOT-0001" />
      </label>
      <button class="btn primary" type="button" data-testid="register-plot-check" @click="registerCheck">
        登记本员现场核对
      </button>
      <span class="panel-hint">已核对样地：{{ checkedPlots.length ? checkedPlots.join('、') : '无' }}</span>
    </div>

    <form class="verify-form" @submit.prevent="runVerify">
      <label class="inline-field grow">
        <span>施肥记录编号</span>
        <select v-model.number="fertilizerId" data-testid="fert-select">
          <option v-for="row in fertRows" :key="String(row.id)" :value="Number(row.id)">
            #{{ row.id }}（{{ row.登记编号 || '无登记编号' }}，{{ row.status }}）
          </option>
        </select>
      </label>
      <label class="inline-field">
        <span>本次核对样地</span>
        <input v-model="targetPlot" data-testid="target-plot" placeholder="如 PLOT-0001" />
      </label>
      <label class="inline-field grow">
        <span>本地导出的样本凭据</span>
        <textarea
          v-model="credentialText"
          class="cred-input"
          data-testid="credential-input"
          rows="2"
          placeholder="粘贴土壤样本入口导出的凭据 JSON"
        ></textarea>
      </label>
      <div class="form-actions">
        <button class="btn" type="submit" data-testid="verify-credential">核对凭据（不确认）</button>
        <button class="btn primary" type="button" data-testid="confirm-fertilizer" @click="runConfirm">
          确认配肥
        </button>
      </div>
    </form>

    <p
      v-if="verifyMessage"
      class="verify-msg"
      :class="verifyOk ? 'ok-text' : 'error-text'"
      data-testid="verify-message"
    >
      {{ verifyMessage }}
    </p>

    <div class="table-scroll">
      <table class="data-table" data-testid="application-table">
        <thead>
          <tr>
            <th>实用配肥号</th>
            <th>土样办理号</th>
            <th>施肥记录</th>
            <th>实用样本</th>
            <th>实用样地</th>
            <th>办理时间</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in applications"
            :key="item.id"
            :data-testid="`app-row-${item.id}`"
            :data-handling="item.办理号"
          >
            <td>#{{ item.id }}</td>
            <td class="mono">{{ item.办理号 }}</td>
            <td>#{{ item.fertilizerId }}</td>
            <td>土壤样本 #{{ item.soilId }}</td>
            <td>{{ item.样地编号 }}</td>
            <td>{{ formatTime(item.createdAt) }}</td>
          </tr>
          <tr v-if="!applications.length">
            <td colspan="6" class="empty-state">还没有实用配肥，凭据核对通过后确认配肥才会写入</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

import {
  confirmFertilizer,
  listApplications,
  listPlotChecks,
  registerPlotCheck,
  verifyCredential,
} from '@/api/local-service'
import { listRows } from '@/data/local-store'
import type { EntryRow, FertilizerApplication } from '@/data/types'

const props = defineProps<{ tick: number }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const plotInput = ref('')
const targetPlot = ref('PLOT-0001')
const credentialText = ref('')
const fertilizerId = ref(1)
const fertRows = ref<EntryRow[]>([])
const applications = ref<FertilizerApplication[]>([])
const checkedPlots = ref<string[]>([])
const verifyMessage = ref('')
const verifyOk = ref(false)

function refresh() {
  fertRows.value = listRows('fertilizer')
  applications.value = listApplications()
  checkedPlots.value = listPlotChecks()
}

function registerCheck() {
  const result = registerPlotCheck(plotInput.value)
  verifyOk.value = result.ok
  verifyMessage.value = result.message
  if (result.ok) {
    plotInput.value = ''
    refresh()
  }
}

function runVerify() {
  const result = verifyCredential(credentialText.value, targetPlot.value.trim())
  verifyOk.value = result.ok
  const appliedHint = result.applied ? '（该办理已产生过实用配肥，重试只回放）' : ''
  verifyMessage.value = `${result.message}${appliedHint}`
}

function runConfirm() {
  const result = confirmFertilizer(fertilizerId.value, credentialText.value, targetPlot.value.trim())
  verifyOk.value = result.ok
  verifyMessage.value = result.replayed ? `${result.message}（重放，不新增实用配肥）` : result.message
  if (result.ok) {
    refresh()
    emit('changed')
  }
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

watch(() => props.tick, refresh)
onMounted(refresh)
</script>

<style scoped>
.domain-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
  margin: 16px 0;
}
.panel-title {
  margin: 0 0 10px;
  font-size: 15px;
}
.panel-toolbar {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.verify-form {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  flex-wrap: wrap;
  padding: 12px;
  background: #fafbfc;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.inline-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
.inline-field.grow {
  flex: 1 1 260px;
}
.inline-field input,
.inline-field select,
.cred-input {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  font-size: 13px;
  min-width: 140px;
}
.cred-input {
  width: 100%;
  box-sizing: border-box;
  font-family: monospace;
  font-size: 12px;
  min-width: 260px;
}
.form-actions {
  display: flex;
  gap: 8px;
}
.verify-msg {
  font-size: 13px;
  margin: 10px 0;
}
.panel-hint {
  font-size: 12px;
  color: var(--muted);
}
.mono {
  font-family: monospace;
  font-size: 12px;
}
.ok-text {
  color: #027a48;
}
</style>
