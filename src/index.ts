import fs from 'fs'
import path from 'path'
import chokidar from 'chokidar'

import fg from 'fast-glob'

type Options = {
  dst: string | 'src/DynamicRenderer.vue'
  dirs: string
  property?:boolean
}
const removeKeys = new Set(['src', 'components', 'index.vue'])

function toKebabCase(name: string) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_\s]+/g, '-').toLowerCase()
}


/**
 * 自动生成 DynamicRenderer.vue
 */
export default function dynamicRendererPlugin(options: Options) {
  const {
    dirs = 'src/components/**/*.vue',
    dst = 'src/layouts/DynamicRenderer.vue',
  } = options

  const absOutputFile = path.resolve(process.cwd(), dst)
  const modules = fg.sync(dirs)

  function generateRenderer() {

    const importLines = []
    const renderLines = []
    const componentNames: string[] = []
    modules.forEach((path:string) => {
      const parts = path.split('/').filter(p => p && !removeKeys.has(p)).map(e => e.toLowerCase())
      const rawName = parts.join('-').replace('.vue', '')
      const kebab = toKebabCase(rawName)
      const pascal = rawName.split(/[-_]/)
        .map(s => s.charAt(0).toUpperCase() + s.slice(1))
        .join('')

      importLines.push(`import ${pascal} from '${path}'`)
      // 收集基础组件名（index.vue 生成，不含 -property 后缀），作为运行时可渲染白名单
      if (!kebab.endsWith('-property')) componentNames.push(kebab)
      if (options.property) {
        renderLines.push(`<${kebab} v-if="(props.property?(item.component+'-property'):item.component) === '${kebab}'" :schema="item" />`)
      }else {
        renderLines.push(`<${kebab} v-if="item.component === '${kebab}'" :schema="item"  />`)
      }
    })
    const knownArray = componentNames.map(n => `  '${n}',`).join('\n')
    const propsLine = options.property
      ? 'const props = defineProps<{ layout: HiapiCloudSchemas,property:Boolean  }>()'
      : 'const props = defineProps<{ layout: HiapiCloudSchemas }>()'
    const resolveNameBody = options.property
      ? `if (!item?.component) return ''\n  return props.property ? item.component + '-property' : item.component`
      : `return item?.component ?? ''`

    const content = `
<template>
<!--兼容小程序  输出所有组建 -->
<!--{{schemas}}-->
  <view v-for="(item, idx) in schemas" :key="idx">
  ${renderLines.join('\n')}
  <!-- 未知/未注册组件占位提示（生成器自动生成，勿手改）-->
  <view v-if="!isKnown(item)" class="missing-component">
    <text class="missing-icon">⚠️</text>
    <view class="missing-body">
      <text class="missing-title">组件未渲染</text>
      <text class="missing-name">{{ resolveName(item) || '未知组件' }}</text>
      <text class="missing-tip">该组件未注册或未实现，请检查装修配置或更新版本</text>
    </view>
  </view>
  </view>
</template>

<script setup lang="ts">
import type {HiapiCloudSchema,HiapiCloudSchemas} from "@hiapi/hiapi-cloud-web-basic"
${propsLine}
const schemas:ComputedRef<Array<HiapiCloudSchema>> = computed(()=>props.layout?.schemas??[])

// 已注册组件白名单（生成器根据 components 目录自动生成，勿手改）
const KNOWN_COMPONENTS = new Set<string>([
${knownArray}
])

// 当前渲染目标组件名（property 模式带 -property 后缀，用于占位展示）
function resolveName(item: HiapiCloudSchema): string {
  ${resolveNameBody}
}

// 组件是否已注册可渲染
function isKnown(item: HiapiCloudSchema): boolean {
  return KNOWN_COMPONENTS.has(item?.component ?? '')
}
</script>

<style scoped>
.missing-component {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  margin: 16rpx 24rpx;
  padding: 24rpx 28rpx;
  background: #fff8f0;
  border: 2rpx dashed #f0a020;
  border-radius: 16rpx;
}
.missing-icon { font-size: 36rpx; margin-right: 16rpx; line-height: 1.4; }
.missing-body { display: flex; flex-direction: column; flex: 1; }
.missing-title { font-size: 28rpx; color: #d97706; font-weight: 600; }
.missing-name { font-size: 26rpx; color: #333; margin: 6rpx 0; word-break: break-all; }
.missing-tip { font-size: 22rpx; color: #999; }
</style>
`
    fs.writeFileSync(absOutputFile, content)
    console.log(`✅ [DynamicRenderer] 已生成 (${modules.length} 个组件)`)
  }
  let watcher = null;

  return {
    name: 'vite-plugin-dynamic-renderer',
    // apply: 'serve', // 仅开发模式生效
    config(config, { command }) {
      this._isBuild = command === 'build'
    },

    buildStart() {
        generateRenderer();

      // 只有在 dev 模式下才启动文件监听
      if (this._isBuild) return

      if (!this._watcher) {
        this._watcher = chokidar.watch(dirs, { ignoreInitial: true })
        this._watcher.on('add', generateRenderer)
        this._watcher.on('unlink', generateRenderer)
      }

    },
    closeBundle() {
      // Vite/Rollup 整个流程结束时调用，这里关闭 watcher 比较保险
      if (this._watcher) {
        this._watcher.close()
        this._watcher = null
      }
    },

  }
}
