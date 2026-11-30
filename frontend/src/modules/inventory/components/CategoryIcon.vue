<script setup lang="ts">
import { computed } from 'vue'
import {
  BookOpen,
  CircuitBoard,
  Cpu,
  Gamepad,
  Glasses,
  Image,
  Keyboard,
  Music,
  Network,
  Package,
  Puzzle,
} from '@lucide/vue'

const props = defineProps<{ name: string; size?: number }>()
const icons = new Map([
  ['hardware', Cpu],
  ['electronica', CircuitBoard],
  ['redes', Network],
  ['perifericos', Keyboard],
  ['realidad virtual', Glasses],
  ['consolas y videojuegos', Gamepad],
  ['videojuegos', Gamepad],
  ['multimedia', Image],
  ['juegos de mesa', Puzzle],
  ['instrumentos musicales', Music],
  ['libros', BookOpen],
])
const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')

const icon = computed(() => icons.get(normalize(props.name)) ?? Package)
</script>
<template><component :is="icon" :size="size ?? 22" aria-hidden="true" /></template>
