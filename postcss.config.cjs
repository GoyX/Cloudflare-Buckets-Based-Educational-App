module.exports = {
  plugins: {
    // optimize.minify: Lightning CSS minification (the committed build.css was unminified).
    "@tailwindcss/postcss": { optimize: { minify: true } },
    autoprefixer: {},
  },
};
