<template>
  <section class="domain-panel" data-testid="soil-confirm-panel">
    <h3 class="panel-title">土样确认办理与本机存储</h3>
    <div class="panel-toolbar">
      <button
        class="btn"
        type="button"
        :class="{ primary: failing }"
        data-testid="toggle-fail-writes"
        @click="toggleFailWrites"
      >
        {{ failing ? '恢复空间（关闭写入故障）' : '模拟手机存储写满' }}
      </button>
      <button class="btn" type="button" data-testid="reopen-app" @click="reopenApp">
        重开应用（重读本机存储）
      </button>
      <span class="panel-hint" :class="{ 'hint-danger': failing }" data-testid="storage-state">
        {{ failing ? '当前存储写满：确认无法落盘，不能算作完成' : '存储正常：确认结果会写入本机' }}
      </span>
    </div>

    <div class="table-scroll">
      <table class="data-table" data-testid="soil-tx-table">
        <thead>
          <tr>
            <th>办理号</th>
            <th>土壤样本</th>
            <th>样地编号</th>
            <th>结局</th>
            <th>已落盘</th>
            <th>办理时间</th>
            <th>本地导出凭据</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="tx in reversedTx"
            :key="tx.办理号"
            :data-testid="`tx-row-${tx.办理号}`"
            :data-outcome="tx.outcome"
          >
            <td class="mono">{{ tx.办理号 }}</td>
            <td>#{{ tx.soilId }}（{{ tx.样本登记编号 }}）</td>
            <td>{{ tx.样地编号 || '—' }}</td>
            <td :class="tx.outcome === '办成' ? 'ok-text' : 'error-text'">{{ tx.outcome }}</td>
            <td>{{ tx.persisted ? '是' : '否' }}</td>
            <td>{{ formatTime(tx.createdAt) }}</td>
            <td>
              <button class="link" type="button" :data-testid="`copy-cred-${tx.办理号}`" @click="showCredential(tx)">
                查看并复制凭据
              </button>
            </td>
          </tr>
          <tr v-if="!txList.length">
            <td colspan="7" class="empty-state">还没有确认办理，在上方列表对土壤样本执行「确认样本」</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="lastCredential" class="credential-box">
      <span class="panel-hint">本地导出凭据（发给施肥员的就是这段文本）：</span>
      <textarea
        v-model="lastCredential"
        class="credential-text"
        data-testid="last-credential"
        readonly
        rows="4"
      ></textarea>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import {
  exportCredential,
  listSoilConfirmTx,
  reloadCache,
  reloadLedgers,
  setFailWrites,
  writesFailing,
} from '@/api/local-service'
import type { SoilConfirmTx } from '@/data/types'

const props = defineProps<{ tick: number }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const txList = ref<SoilConfirmTx[]>([])
const failing = ref(writesFailing())
const lastCredential = ref('')

const reversedTx = computed(() => [...txList.value].reverse())

function refresh() {
  txList.value = listSoilConfirmTx()
  failing.value = writesFailing()
}

function toggleFailWrites() {
  setFailWrites(!failing.value)
  failing.value = writesFailing()
}

function reopenApp() {
  // 丢弃内存缓存与账本缓存，下次读取全部回到本机存储里的真实数据。
  reloadCache()
  reloadLedgers()
  refresh()
  emit('changed')
}

function showCredential(tx: SoilConfirmTx) {
  lastCredential.value = exportCredential(tx)
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(lastCredential.value).catch(() => undefined)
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
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.panel-hint {
  font-size: 12px;
  color: var(--muted);
}
.hint-danger {
  color: #b42318;
  font-weight: 600;
}
.mono {
  font-family: monospace;
  font-size: 12px;
}
.ok-text {
  color: #027a48;
}
.credential-box {
  margin-top: 10px;
}
.credential-text {
  width: 100%;
  box-sizing: border-box;
  margin-top: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px;
  font-family: monospace;
  font-size: 12px;
}
</style>
