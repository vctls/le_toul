in vec4 a_path; // the right edge's x when the bar appears and when it arrives, then those two times
in vec3 a_bar;  // the middle's y, the width and the height
in vec3 a_color;
uniform float u_trail; // how long the trail takes to reach where the bar is, in seconds
out vec2 v_at; // the x, and the distance from the bar's middle in y
flat out vec3 v_edges; // the x of the trail's end, of the bar's left edge and of its right edge
flat out float v_halfHeight;
flat out float v_opacity;
flat out vec3 v_color;

const float FADE_IN = 0.25;
const float FADE_OUT = 0.15;

/**
 * Get the x of the bar's right edge at a time.
 * After it arrives, the bar keeps its speed and moves through the text as it fades out.
 */
float rightEdgeAt(float t) {
  return mix(a_path.x, a_path.y, max((t - a_path.z) / (a_path.w - a_path.z), 0.0));
}

void main() {
  float appears = a_path.z;
  float arrives = a_path.w;
  if (u_time < appears || u_time > arrives + FADE_OUT) {
    // The quad is outside the clip volume, so that nothing is drawn.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  v_color = a_color;
  float width = a_bar.y;
  float right = rightEdgeAt(u_time);
  // The trail starts where the bar was, and never before the bar appeared.
  float end = rightEdgeAt(max(u_time - u_trail, appears)) - width;
  v_edges = vec3(end, right - width, right);
  v_halfHeight = a_bar.z / 2.0;
  v_opacity = min((u_time - appears) / FADE_IN, 1.0) *
    clamp(1.0 - (u_time - arrives) / FADE_OUT, 0.0, 1.0);
  // The quad is a pixel larger on each side, for the antialiased edges.
  vec2 pixel = u_canvas / u_resolution;
  vec2 corner = quadCorner();
  v_at = vec2(
    mix(end - pixel.x, right + pixel.x, corner.x * 0.5 + 0.5),
    corner.y * (v_halfHeight + pixel.y)
  );
  gl_Position = scriptToClip(vec2(v_at.x, a_bar.x + v_at.y));
}
