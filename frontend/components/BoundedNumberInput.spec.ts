import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import BoundedNumberInput from "./BoundedNumberInput.vue";

function mountField(modelValue: number, min: number, max: number) {
  const wrapper = mount(BoundedNumberInput, {
    props: {
      modelValue,
      min,
      max,
      "onUpdate:modelValue": (value: number) => wrapper.setProps({ modelValue: value }),
    },
  });
  const input = wrapper.find("input");
  return {
    type: (text: string) => input.setValue(text),
    leave: () => input.trigger("blur"),
    shown: () => input.element.value,
    emitted: () => (wrapper.emitted("update:modelValue") ?? []).map(([value]) => value),
    value: () => wrapper.props("modelValue"),
  };
}

describe("BoundedNumberInput", () => {
  it.each([
    { typed: "-9", bound: 0 },
    { typed: "50", bound: 20 },
  ])("replaces $typed by $bound when the field loses focus", async ({ typed, bound }) => {
    const field = mountField(6, 0, 20);

    await field.type(typed);
    expect(field.value()).toBe(6);

    await field.leave();
    expect(field.value()).toBe(bound);
    expect(field.shown()).toBe(String(bound));
  });

  it("shows the bound again when the value was already at that bound", async () => {
    const field = mountField(0, 0, 20);

    await field.type("-9");
    await field.leave();

    expect(field.shown()).toBe("0");
  });

  it("leaves a number alone while its first digits are out of range", async () => {
    const field = mountField(-9, -30, -6);

    await field.type("-1");
    expect(field.shown()).toBe("-1");
    expect(field.emitted()).toEqual([]);

    await field.type("-14");
    expect(field.emitted()).toEqual([-14]);
  });

  it("goes back to the last value when it is left empty", async () => {
    const field = mountField(6, 0, 20);

    await field.type("");
    await field.leave();

    expect(field.value()).toBe(6);
    expect(field.shown()).toBe("6");
  });
});
