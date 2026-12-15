<template>
  <div class="card settings-section">
    <div class="card-header">
      <button
        type="button"
        class="card-header-title"
        :aria-controls="id"
        :aria-expanded="open"
        @click="open = !open"
      >
        <b-icon class="chevron" icon="angle-right"></b-icon>
        {{ title }}
      </button>
      <viewport-tooltip v-if="tooltip" class="header-tooltip" wide :label="tooltip">
        <b-icon size="is-small" icon="circle-question"></b-icon>
      </viewport-tooltip>
    </div>
    <div :id="id" ref="body" class="settings-section-body">
      <div class="card-content">
        <slot />
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, ref } from "vue";
import ViewportTooltip from "@/components/ViewportTooltip.vue";
import { persistJsonRef } from "@/lib/persistence";
import { slide } from "@/lib/slide";

const openSections = ref<Record<string, boolean>>({});
persistJsonRef("settingsSections.open", openSections);

/**
 * A titled group of settings that a click on its header opens or collapses.
 */
export default defineComponent({
  components: { ViewportTooltip },
  props: {
    title: { type: String, required: true },
    id: { type: String, required: true },
    tooltip: { type: String, default: "" },
    initiallyOpen: { type: Boolean, default: false },
  },
  data() {
    return { open: openSections.value[this.id] ?? this.initiallyOpen };
  },
  mounted() {
    if (!this.open) {
      (this.$refs.body as HTMLElement).style.display = "none";
    }
  },
  watch: {
    open(open: boolean) {
      openSections.value[this.id] = open;
      slide(this.$refs.body as HTMLElement, open);
    },
  },
});
</script>

<style scoped>
.settings-section {
  --section-border-color: var(--bulma-border);
  margin-top: 1rem;
  border: 1px solid var(--section-border-color);
  border-radius: var(--bulma-radius);
  box-shadow: none;
}

.settings-section:has(> .card-header:hover) {
  --section-border-color: var(--bulma-border-hover);
}

/* The title stays in view while any part of its section does.
The header covers the card's top border
and draws the card's top edge again in its pseudo-elements,
so a stuck header keeps that edge.
The bottom corners are rounded like the inside of the card's,
because a collapsed section ends right below the header.
The z-index is above Bulma's controls, which raise themselves up to 4. */
.settings-section > .card-header {
  position: sticky;
  top: 0;
  z-index: 5;
  align-items: center;
  margin-top: -1px;
  padding-top: 1px;
  border-radius: 0 0 calc(var(--bulma-radius) - 1px) calc(var(--bulma-radius) - 1px);
  background-color: var(--bulma-card-background-color);
  box-shadow: none;
}

/* The page's colour hides the card's side borders above a stuck header's rounded corners. */
.card-header::before {
  content: "";
  position: absolute;
  inset: 0 -1px auto;
  z-index: -1;
  height: var(--bulma-radius);
  background-color: var(--bulma-body-background-color);
}

/* The outline stops short of the header's bottom corners,
where a collapsed section's own rounded corners show. */
.card-header::after {
  content: "";
  position: absolute;
  inset: 0 -1px var(--bulma-radius);
  z-index: -1;
  border: 1px solid var(--section-border-color);
  border-bottom: none;
  border-radius: var(--bulma-radius) var(--bulma-radius) 0 0;
  background-color: var(--bulma-card-background-color);
}

.card-header-title {
  flex-grow: 0;
  gap: 0.25rem;
  border: none;
  padding: calc(0.5em - 1px) 0.25rem calc(0.5em - 1px) calc(0.75em - 1px);
  background: none;
  font-family: inherit;
  font-size: inherit;
  text-align: start;
  cursor: pointer;
}

/* The whole header toggles the section, except the tooltip's icon. */
.card-header-title::after {
  content: "";
  position: absolute;
  inset: 0;
}

.card-header-title:focus-visible {
  outline: none;
}

.card-header-title:focus-visible::after {
  outline: auto;
}

.header-tooltip {
  z-index: 1;
}

.chevron {
  transition: transform 250ms ease;
}

.card-header-title[aria-expanded="true"] .chevron {
  transform: rotate(90deg);
}

.settings-section-body {
  transition: height 250ms ease;
}

.card-content {
  padding: 0 calc(0.75em - 1px) 0.75rem;
}

/* With no transition, slide() snaps the section to its end state. */
@media (prefers-reduced-motion: reduce) {
  .settings-section-body,
  .chevron {
    transition: none;
  }
}
</style>
