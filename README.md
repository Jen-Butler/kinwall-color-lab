# Color Lab

A Kinwall activity about mixing paint, ages 5 and up. Everything is saved for each person.

- **Match It:** a color is shown; drop at least two paints on the board, stir until they're blended, and tap Done: your color flies in beside the target with how close you got. Add more, try again or go on to the next. All nine paints are on the shelf, and every color takes four to six of them, up to 10 drops in all; one that two paints can match is never used. There's a warm-up with four paints for little ones, and a mode to match from memory. After a try it says what's off ("The target is lighter and more yellow") and can show the recipe.
- **Today's Color:** one color a day, the same for everyone, with the family's best scores side by side.
- **Free Mix:** mix anything, name it and save it.
- **Swatch Book:** up to 80 colors with their recipes, each ready to mix again.

Scores go by how different two colors look (CIEDE2000). 100% is the very same color, 95% is hard to tell apart,
and a match is 85% or better: a difference you have to look for. A mix that's plainly another color scores under 50%.
Your average counts the first try at each color. There's no sound, so music in Kinwall keeps playing.

- `color.js`: the paints, how they mix (Kubelka-Munk, so yellow and blue make green), the score, names and the colors to match.
- `wet.js`: wet paint on the graphics chip (WebGL2 shaders). It flows round the blade without gaining or losing any, folds into marbled streaks, and is lit with ridges, reflections and shadows. `HOLD` and `BLEND` set the feel.
- `board.js` and `paint.js`: a simpler board and picture, for computers without WebGL2 or too slow for `wet.js`.
- `app.js`: the screens. `kinwall.js`: Kinwall's SDK, unchanged.
- Tests: `node --test test/logic.test.js`.
- Preview: `python3 -m http.server 8000`, then open http://localhost:8000/dev/.
- Package: `scripts/package.sh` builds `kinwall-plugin.zip`.

## Installing and updating

In Kinwall (self-hosted), go to **Activities → Get more activities → From anywhere** and add this
repository's link, or upload `kinwall-plugin.zip`. Saved colors and progress are kept across updates.

## Releasing a new version

1. Change `version` in `kinwall-plugin.json` (the `id` never changes).
2. Commit, then tag and push: `git tag v1.0.0 && git push origin main v1.0.0`.

The Release workflow runs the tests, builds the package and publishes the release.

Built from [kinwall-plugin-hello-world](https://github.com/JohnDuprey/kinwall-plugin-hello-world).
