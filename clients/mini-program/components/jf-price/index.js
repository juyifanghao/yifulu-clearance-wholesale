const { priceParts, money } = require("../../utils/format");

Component({
  options: {
    addGlobalClass: true,
  },
  properties: {
    cents: {
      type: Number,
      value: -1,
    },
    intText: {
      type: String,
      value: "",
    },
    decText: {
      type: String,
      value: "",
    },
    unit: {
      type: String,
      value: "",
    },
    originalCents: {
      type: Number,
      value: 0,
    },
    size: {
      type: String,
      value: "md",
    },
    theme: {
      type: String,
      value: "red",
    },
  },
  data: {
    resolvedInt: "0",
    resolvedDec: ".00",
    originalText: "",
    isLong: false,
  },
  observers: {
    "cents, intText, decText, originalCents"(cents, intText, decText, originalCents) {
      let iTxt = String(intText || "");
      let dTxt = String(decText || "");
      if (!iTxt && Number.isFinite(Number(cents)) && Number(cents) >= 0) {
        const parts = priceParts(Math.round(Number(cents)));
        iTxt = parts.int;
        dTxt = parts.dec;
      }
      if (!iTxt) {
        iTxt = "0";
        dTxt = ".00";
      }
      if (dTxt && !dTxt.startsWith(".")) {
        dTxt = "." + dTxt;
      }
      const origNum = Math.round(Number(originalCents) || 0);
      const curCents = Number(cents);
      const showOrig = origNum > 0 && (!Number.isFinite(curCents) || curCents < 0 || origNum > curCents);
      const digitsOnly = iTxt.replace(/[^0-9]/g, "");
      this.setData({
        resolvedInt: iTxt,
        resolvedDec: dTxt,
        originalText: showOrig ? money(origNum) : "",
        isLong: digitsOnly.length >= 5,
      });
    },
  },
});
