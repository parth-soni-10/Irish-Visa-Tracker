# Notebooks

## `data-science.ipynb`

Reads `data/data-science.json` and prints the tables behind the published
seasonality, change-point and survival outputs. It is a reader, not a second
implementation: the JSON is the artifact, and the notebook checks that its
parts agree.

Regenerate the JSON from the committed data:

```bash
node tools/data-science.mjs --write
```

Run the notebook:

```bash
python -m pip install jupyter
jupyter notebook docs/notebooks/data-science.ipynb
```

The survival section stays `insufficient` until at least 10 community reports
carry both an application date and a decision date. It is never filled from
`data/training_data.json`, which is synthetic.
