<script setup lang="ts">
import { computed } from "vue";
import { useData, withBase } from "vitepress";

// Marks what only a coming version has. It disappears once that is released,
// as the site is built with the version in the package.json of the tool.
const props = defineProps<{ since: string }>();
const { theme } = useData();

const toNumbers = (version: string) => version.split(".").map(Number);
const isUnreleased = computed(() => {
  const current = toNumbers(theme.value.version);
  const since = toNumbers(props.since);
  const index = since.findIndex((part, i) => part !== current[i]);
  return index !== -1 && since[index] > current[index];
});
</script>

<template>
  <div v-if="isUnreleased" class="warning custom-block">
    <p class="custom-block-title">Coming in the next version</p>
    <slot />
    <p>
      To use it now,
      <a :href="withBase('/guide/getting-started#try-the-next-version')">install the preview</a>.
    </p>
  </div>
</template>
