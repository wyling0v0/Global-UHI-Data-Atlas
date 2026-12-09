# Global UHI Data Atlas

An interactive 3D globe comparing urban heat island (UHI) data availability across cities worldwide: how many years are covered, at what spatio-temporal granularity, and whether surface (LST-UHI) and air-temperature (AirT-UHI) data can be aligned in the same city.

The site shows metadata only, and maps ready-made UHI products only. Raw temperature products (MODIS LST, ERA5, …) are listed as links in each city's detail panel.

## Run locally

```bash
python3 -m http.server 8123   # then open http://localhost:8123
```

Related: [UHI-Bench Explorer](https://wyling0v0.github.io/UHIWeb/)
