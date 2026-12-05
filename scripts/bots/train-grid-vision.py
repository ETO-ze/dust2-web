"""Train the game-only one-class YOLO-style head on synthetic actor silhouettes.
No screenshots, online services or production dependencies are required.
Run from the repository root with Python, NumPy and CPU PyTorch.
"""
import json
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

STRIDE, PATCH, HIDDEN = 4, 16, 16
rng = np.random.default_rng(4821)
torch.manual_seed(4821)
torch.set_num_threads(2)
net = nn.Sequential(nn.Linear(PATCH ** 2, HIDDEN), nn.ReLU(), nn.Linear(HIDDEN, 5))

def batch(n):
    # Patches are centered on a 4 x 4 output cell, exactly as in Node.
    inside = rng.random(n) < .47
    cx = rng.uniform(-4, 20, n)
    cy = rng.uniform(-8, 24, n)
    cx[inside] = rng.uniform(6, 10, inside.sum())
    cy[inside] = rng.uniform(6, 10, inside.sum())
    height = np.exp(rng.uniform(np.log(2), np.log(24), n))
    width = np.maximum(1.1, height * rng.uniform(.29, .65, n))
    yy, xx = np.ogrid[:PATCH, :PATCH]
    y = (yy + .5 - cy[:, None, None]) / height[:, None, None] + .5
    x = np.abs(xx + .5 - cx[:, None, None]) / width[:, None, None]
    silhouette = (y >= 0) & (y < 1) & (x <= np.where(y < .23, .35, np.where(y < .67, .5, .4)))
    # Empty background, targets clipped by obstacles, and pixel quantization.
    dist = rng.random(n)
    silhouette[dist < .08] = False
    silhouette &= (dist[:,None,None] > .22) | (y < .68)
    obj = ((cx >= 6) & (cx < 10) & (cy >= 6) & (cy < 10) & silhouette.any((1, 2)))
    labels = np.stack([obj, (cx - 6) / 4, (cy - 6) / 4, width / 16, height / 16], axis=1)
    return torch.tensor(silhouette.reshape(n, -1),dtype=torch.float32), torch.tensor(labels,dtype=torch.float32)

optimizer = torch.optim.AdamW(net.parameters(),lr=.003)
for step in range(1400):
    image, truth = batch(256)
    pred = net(image)
    mask = truth[:,0].bool()
    loss = F.binary_cross_entropy_with_logits(pred[:,0],truth[:,0]) + 2 * F.smooth_l1_loss(pred[mask,1:],truth[mask,1:])
    optimizer.zero_grad()
    loss.backward()
    optimizer.step()
with torch.no_grad():
    image, truth = batch(4096)
    prediction = net(image)
    found = prediction[:,0].sigmoid() >= .5
    wanted = truth[:,0].bool()
    print('synthetic held-out patches precision / recall', float((found & wanted).sum()/found.sum()), float((found & wanted).sum()/wanted.sum()))
data = {k: np.round(p.detach().numpy().flatten(), 6).tolist() for k,p in
        [('kernel',net[0].weight),('bias',net[0].bias),('head',net[2].weight),('outBias',net[2].bias)]}
Path('server/grid-vision-weights.json').write_text(json.dumps(data,separators=(',',':')), encoding='utf-8')
