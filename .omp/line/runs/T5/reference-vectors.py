"""Generate independent Rothermel vectors with Pyretechnics 2026.5.15.

Pyretechnics implements Rothermel 1972 with Albini 1976 corrections. Fuel
moisture tuple order is dead 1h/10h/100h/dead herb/live herb/live woody.
The engine contract fixes live classes at 90%, so dynamic dead-herb moisture
tracks 1h moisture exactly as `fuel_models.moisturize` requires.
"""
import json
from pyretechnics import fuel_models, surface_fire


def behavior(code, moistures, wind_mps=0.0, wind_from_deg=0.0, slope=0.0, aspect_deg=0.0):
    one, ten, hundred = (value / 100.0 for value in moistures)
    model = fuel_models.moisturize(
        fuel_models.get_fuel_model(code),
        (one, ten, hundred, one, 0.9, 0.9),
    )
    minimum = surface_fire.calc_surface_fire_behavior_no_wind_no_slope(model)
    maximum = surface_fire.calc_surface_fire_behavior_max(
        minimum,
        wind_mps * 60.0,
        wind_from_deg,
        slope,
        aspect_deg,
        True,
        "rothermel",
    )
    return {
        "base_m_min": minimum["base_spread_rate"],
        "max_m_min": maximum["max_spread_rate"],
        "max_direction_enu": list(maximum["max_spread_direction"]),
    }


vectors = {
    "TL3_6_7_8_calm_flat": behavior(183, (6, 7, 8)),
    "GR2_6_7_8_calm_flat": behavior(102, (6, 7, 8)),
    "TL3_wind_2mps_east": behavior(183, (6, 7, 8), 2.0, 270.0),
    "TL3_slope_30pct_north": behavior(183, (6, 7, 8), slope=0.3, aspect_deg=180.0),
    "TL3_wind_east_slope_north": behavior(183, (6, 7, 8), 2.0, 270.0, 0.3, 180.0),
    "TL3_at_extinction": behavior(183, (20, 20, 20)),
}
print(json.dumps(vectors, indent=2, sort_keys=True))
