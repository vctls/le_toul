in vec2 v_at;
flat in vec3 v_edges;
flat in float v_halfHeight;
flat in float v_opacity;
flat in vec3 v_color;

// The trail's opacity next to the bar. It fades to 0 at the trail's end.
const float TRAIL_OPACITY = 0.6;

void main() {
  vec2 pixel = u_canvas / u_resolution;
  float end = v_edges.x;
  float left = v_edges.y;
  float right = v_edges.z;
  float vertical = clamp((v_halfHeight - abs(v_at.y)) / pixel.y + 0.5, 0.0, 1.0);
  float beforeRight = clamp((right - v_at.x) / pixel.x + 0.5, 0.0, 1.0);
  float bar = clamp((v_at.x - left) / pixel.x + 0.5, 0.0, 1.0) * beforeRight;
  float trail = TRAIL_OPACITY * clamp((v_at.x - end) / max(left - end, 1e-4), 0.0, 1.0) * beforeRight;
  float alpha = max(bar, trail) * vertical * v_opacity;
  fragColor = vec4(v_color * alpha, alpha);
}
